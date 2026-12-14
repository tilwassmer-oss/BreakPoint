/**
 * Matrix-free voxel FEM: grid levels, multigrid V-cycle preconditioner and PCG solver.
 * All elements of a level are identical cubes, so a single 24x24 element matrix is used.
 *
 * Tried and dropped (review D1.2, Float32 V-cycle with Float64 outer CG): no speed-up – the unrolled element kernel
 * is bound by arithmetic, not by memory traffic (bracket, 200k voxels: 18.4 s vs. 18.3 s, 54 vs. 48 iterations).
 * Summing K·x in Float32 made it much worse (2191 iterations: the element contributions cancel for smooth x), and
 * the flexible Polak–Ribière β needed about 60× more iterations than the classic one.
 *
 * Feasibility notes (review P6, not implemented):
 * - WASM SIMD (f64x2) for the element kernels: the unrolled kernels could be emitted as WASM bytecode at runtime like
 *   kernelFor (no toolchain); expected 1.3–2× on K·x and the tangent. But all solver arrays would have to live in one
 *   shared WebAssembly.Memory (threads), a refactor of the whole solver. Supported by all current browsers.
 * - WebGPU: WGSL has no f64, and K·x in Float32 fails (above). Only mixed precision is realistic: the V-cycle in f32
 *   on the GPU as preconditioner, CG and residuals in f64 on the CPU (the f32 V-cycle costs few iterations, above).
 *   The V-cycle is ~60 % of the non-linear analysis (bracket 95k voxels, 4 cores), K·x on a GPU is typically
 *   10× faster, transfers are ~1 MB per CG iteration: overall about 1.5–2× (the tangent stays on the CPU). Needs WGSL
 *   kernels for K·x (node-wise gather or 8-colour scatter), Chebyshev, restriction and prolongation, and a CPU
 *   fallback: WebGPU is not yet available in every browser (Chrome/Edge desktop yes, Firefox/Safari only recently).
 */
import type { LoopJob, LoopRunner } from './nlkernels';
import { wasmKelKernel, wasmKernelFor, type WasmKelKernel, type WasmKernel } from './wasmkernel';

export interface Level {
  /** cell dims and edge length */
  nx: number;
  ny: number;
  nz: number;
  h: number;
  nEl: number;
  /** 8 node ids per element (local order as in hex8.NODE_SIGNS) */
  elNodes: Int32Array;
  /** stiffness weight per element (fill fraction on coarse levels), null = all 1 */
  elW: Float64Array | null;
  /** grid cell index of each element */
  elCell: Int32Array;
  nNodes: number;
  /** grid node index of each node */
  nodeGrid: Int32Array;
  /** grid node index -> node id, -1 if inactive */
  gridToNode: Int32Array;
  /** 1 = Dirichlet (zero displacement), per DOF */
  fixed: Uint8Array;
  /** scaled element matrix (E*h*K1) */
  Ke: Float64Array;
  /** unit element matrix and its scale E*h */
  K1: Float64Array;
  scale: number;
  diag: Float64Array;
  /** estimate of the largest eigenvalue of D^-1 K (for the Chebyshev smoother) */
  lmax: number;
  /** prolongation from the next coarser level to this one (CSR over this level's nodes) */
  pPtr?: Int32Array;
  pIdx?: Int32Array;
  pW?: Float64Array;
  /** dense Cholesky factor (coarsest level only) */
  chol?: Float64Array;
  /** penalty springs: node ids and symmetric 3x3 blocks (xx, yy, zz, xy, yz, zx) */
  penNode: Int32Array;
  penS: Float64Array;
  /**
   * Galerkin coarse operator (topology optimisation): one 24x24 element matrix per element, Pᵀ K_fine P of the
   * element's 8 children (row-major, nEl·576). When set it replaces Ke · elW on this level.
   */
  Kel?: Float64Array;
  /** parallel y = K_el x (set by a MatvecPool); without it the element loop runs on this thread */
  par?: (x: Float64Array, y: Float64Array) => void;
}

/**
 * Runs the element loop of the matrix–vector product on several threads (review D1.1). `attach` is called once the
 * hierarchy is built and may set `Level.par`; `release` removes it again. Implemented in src/worker/pool.ts.
 */
export interface MatvecPool {
  readonly threads: number;
  attach(levels: Level[]): void;
  release(): void;
  /**
   * Runs the element loops of a job (non-linear solver, buckling; see nlkernels.ts) on the threads, split like K·x
   * on level L (review P1). The job's arrays must come from `share`. null: the loops stay on this thread.
   */
  loops?(L: Level, job: LoopJob): LoopRunner | null;
  /** a copy of `a` in a SharedArrayBuffer (for the arrays of a job) */
  share?<T extends Int32Array | Float64Array | Float32Array | Uint8Array>(a: T): T;
}

/** Set penalty springs from a node -> 6-component block map. */
export function setPenalty(L: Level, blocks: Map<number, Float64Array>): void {
  const ids = [...blocks.keys()].sort((a, b) => a - b);
  L.penNode = Int32Array.from(ids);
  L.penS = new Float64Array(ids.length * 6);
  ids.forEach((n, i) => L.penS.set(blocks.get(n)!, i * 6));
}

/** y += S x for all penalty blocks. */
function applyPenalty(L: Level, x: Float64Array, y: Float64Array): void {
  const { penNode, penS } = L;
  for (let i = 0; i < penNode.length; i++) {
    const n3 = penNode[i] * 3, o = i * 6;
    const x0 = x[n3], x1 = x[n3 + 1], x2 = x[n3 + 2];
    y[n3] += penS[o] * x0 + penS[o + 3] * x1 + penS[o + 5] * x2;
    y[n3 + 1] += penS[o + 3] * x0 + penS[o + 1] * x1 + penS[o + 4] * x2;
    y[n3 + 2] += penS[o + 5] * x0 + penS[o + 4] * x1 + penS[o + 2] * x2;
  }
}

/** Build a level from per-cell weights (0 = empty). */
export function buildLevel(
  nx: number, ny: number, nz: number, h: number,
  cellW: Float64Array | Uint8Array, Ke1: Float64Array, E: number, weighted: boolean,
): Level {
  const gx = nx + 1, gy = ny + 1;
  const gridToNode = new Int32Array(gx * gy * (nz + 1)).fill(-1);
  let nEl = 0;
  for (let c = 0; c < cellW.length; c++) if (cellW[c] > 0) nEl++;
  const elNodes = new Int32Array(nEl * 8);
  const elCell = new Int32Array(nEl);
  const elW = weighted ? new Float64Array(nEl) : null;
  const nodeGridList: number[] = [];
  let e = 0;
  const offs = [0, 1, 1 + gx, gx, gx * gy, 1 + gx * gy, 1 + gx + gx * gy, gx + gx * gy];
  for (let k = 0; k < nz; k++)
    for (let j = 0; j < ny; j++)
      for (let i = 0; i < nx; i++) {
        const c = i + nx * (j + ny * k);
        if (!(cellW[c] > 0)) continue;
        const base = i + gx * (j + gy * k);
        for (let a = 0; a < 8; a++) {
          const gn = base + offs[a];
          let nid = gridToNode[gn];
          if (nid < 0) {
            nid = nodeGridList.length;
            gridToNode[gn] = nid;
            nodeGridList.push(gn);
          }
          elNodes[e * 8 + a] = nid;
        }
        elCell[e] = c;
        if (elW) elW[e] = cellW[c];
        e++;
      }
  const nNodes = nodeGridList.length;
  const Ke = new Float64Array(576);
  for (let i = 0; i < 576; i++) Ke[i] = Ke1[i] * E * h;
  return {
    nx, ny, nz, h, nEl, elNodes, elW, elCell, nNodes,
    nodeGrid: Int32Array.from(nodeGridList), gridToNode,
    fixed: new Uint8Array(nNodes * 3), Ke, K1: Ke1, scale: E * h, diag: new Float64Array(nNodes * 3), lmax: 4,
    penNode: new Int32Array(0), penS: new Float64Array(0),
  };
}

export function computeDiag(L: Level): void {
  const { Ke, elNodes, elW, nEl, diag, fixed, Kel } = L;
  diag.fill(0);
  if (Kel) {
    for (let e = 0; e < nEl; e++)
      for (let r = 0; r < 24; r++) diag[elNodes[e * 8 + ((r / 3) | 0)] * 3 + (r % 3)] += Kel[e * 576 + r * 25];
  }
  else for (let e = 0; e < nEl; e++) {
    const w = elW ? elW[e] : 1;
    for (let a = 0; a < 8; a++) {
      const n = elNodes[e * 8 + a];
      for (let d = 0; d < 3; d++) {
        const r = a * 3 + d;
        diag[n * 3 + d] += w * Ke[r * 24 + r];
      }
    }
  }
  for (let i = 0; i < L.penNode.length; i++)
    for (let d = 0; d < 3; d++) diag[L.penNode[i] * 3 + d] += L.penS[i * 6 + d];
  for (let i = 0; i < diag.length; i++) if (fixed[i] || diag[i] === 0) diag[i] = 1;
}

type Kernel = (en: Int32Array, w: Float64Array | null, nEl: number, scale: number, x: Float64Array, y: Float64Array) => void;

const kernelCache = new WeakMap<Float64Array, Kernel>();

/**
 * Element-by-element product with the shared unit element matrix K1, fully unrolled with the
 * matrix entries as constants (about 3x faster than a generic loop). Falls back to a loop if
 * runtime code generation is not allowed (CSP).
 */
export function kernelFor(K1: Float64Array): Kernel {
  let k = kernelCache.get(K1);
  if (k) return k;
  try {
    const lines: string[] = ['for (let e = 0; e < nEl; e++) {', ' const o = e * 8;'];
    for (let a = 0; a < 8; a++) lines.push(` const n${a} = en[o + ${a}] * 3;`);
    for (let a = 0; a < 8; a++) for (let d = 0; d < 3; d++) lines.push(` const x${a * 3 + d} = x[n${a} + ${d}];`);
    lines.push(' const s = w === null ? scale : scale * w[e];');
    for (let r = 0; r < 24; r++) {
      const terms: string[] = [];
      for (let c = 0; c < 24; c++) {
        const v = K1[r * 24 + c];
        if (v !== 0) terms.push(`${v.toPrecision(17)} * x${c}`);
      }
      lines.push(` y[n${(r / 3) | 0} + ${r % 3}] += s * (${terms.join(' + ') || '0'});`);
    }
    lines.push('}');
    k = new Function('en', 'w', 'nEl', 'scale', 'x', 'y', lines.join('\n')) as Kernel;
  } catch {
    k = (en, w, nEl, scale, x, y) => {
      const xe = new Float64Array(24);
      const dof = new Int32Array(24);
      for (let e = 0; e < nEl; e++) {
        for (let a = 0; a < 8; a++) {
          const n3 = en[e * 8 + a] * 3;
          for (let d = 0; d < 3; d++) {
            dof[a * 3 + d] = n3 + d;
            xe[a * 3 + d] = x[n3 + d];
          }
        }
        const s = w === null ? scale : scale * w[e];
        for (let r = 0; r < 24; r++) {
          let v = 0;
          for (let c = 0; c < 24; c++) v += K1[r * 24 + c] * xe[c];
          y[dof[r]] += s * v;
        }
      }
    };
  }
  kernelCache.set(K1, k);
  return k;
}

let wasmOn = true;
/** use the WebAssembly SIMD element kernel where available (default on; off: the JS kernel, for comparisons) */
export function setWasmKernel(on: boolean): void {
  wasmOn = on;
}
export function wasmKernelActive(): boolean {
  return wasmOn;
}

/** a level's arrays in the memory of its WebAssembly kernel: element nodes once, weights, x and y per product */
interface WasmLevel { k: WasmKernel; en: number; w: number; x: number; y: number; W: Float64Array | null; X: Float64Array; Y: Float64Array }
const wasmLevels = new WeakMap<Level, WasmLevel | null>();

/** byte layout of a level in kernel memory: en (Int32 × 8 per element), w (Float64 per element), x, y (Float64 per DOF) */
export function wasmLayout(nEl: number, nDof: number): { en: number; w: number; x: number; y: number; bytes: number } {
  const en = 0, w = nEl * 32, x = w + nEl * 8, y = x + nDof * 8;
  return { en, w, x, y, bytes: y + nDof * 8 };
}

/** below this many elements the JS kernel is used: compiling the module costs more than it saves */
const WASM_MIN_ELEMENTS = 4000;
function wasmLevel(L: Level): WasmLevel | null {
  if (!wasmOn || L.nEl < WASM_MIN_ELEMENTS) return null;
  let c = wasmLevels.get(L);
  if (c !== undefined) return c;
  c = null;
  const nDof = L.nNodes * 3;
  const lay = wasmLayout(L.nEl, nDof);
  const k = wasmKernelFor(L.K1, lay.bytes);
  if (k) {
    const buf = k.memory.buffer;
    new Int32Array(buf, lay.en, L.nEl * 8).set(L.elNodes);
    c = { k, en: lay.en, w: lay.w, x: lay.x, y: lay.y, W: new Float64Array(buf, lay.w, L.nEl), X: new Float64Array(buf, lay.x, nDof), Y: new Float64Array(buf, lay.y, nDof) };
  }
  wasmLevels.set(L, c);
  return c;
}

/** y = Σ_e s_e K1 x_e on this thread (y overwritten): the WebAssembly SIMD kernel, else the unrolled JS kernel */
function elementProduct(L: Level, x: Float64Array, y: Float64Array): void {
  const c = wasmLevel(L);
  if (c) {
    if (L.elW) c.W!.set(L.elW);
    c.X.set(x);
    c.Y.fill(0);
    c.k.run(c.en, L.elW ? c.w : 0, 0, L.nEl, L.scale, c.x, c.y);
    y.set(c.Y);
    return;
  }
  y.fill(0);
  kernelFor(L.K1)(L.elNodes, L.elW, L.nEl, L.scale, x, y);
}

/** y = K_el x: internal elastic forces without supports and without Dirichlet masking. */
export function elasticForce(L: Level, x: Float64Array, y: Float64Array): void {
  elementProduct(L, x, y);
}

/** y = K x (fixed DOFs: x assumed 0, y set to 0). */
export function matvec(L: Level, x: Float64Array, y: Float64Array): void {
  if (L.Kel) kelMatvec(L, x, y);
  else if (L.par) L.par(x, y);
  else elementProduct(L, x, y);
  if (L.penNode.length) applyPenalty(L, x, y);
  const fixed = L.fixed;
  for (let i = 0; i < y.length; i++) if (fixed[i]) y[i] = 0;
}

/** Coarsen a level by 2 in each direction; sets the prolongation on `fine` and coarse fixed DOFs. */
export function coarsen(fine: Level, Ke1: Float64Array, E: number): Level {
  const cx = Math.ceil(fine.nx / 2), cy = Math.ceil(fine.ny / 2), cz = Math.ceil(fine.nz / 2);
  const cellW = new Float64Array(cx * cy * cz);
  const fnx = fine.nx, fny = fine.ny;
  for (let e = 0; e < fine.nEl; e++) {
    const c = fine.elCell[e];
    const i = c % fnx, j = Math.floor(c / fnx) % fny, k = Math.floor(c / (fnx * fny));
    const cc = (i >> 1) + cx * ((j >> 1) + cy * (k >> 1));
    cellW[cc] += (fine.elW ? fine.elW[e] : 1) / 8;
  }
  const coarse = buildLevel(cx, cy, cz, fine.h * 2, cellW, Ke1, E, true);

  // Prolongation: trilinear interpolation of coarse nodes onto fine nodes
  const fgx = fine.nx + 1, fgy = fine.ny + 1;
  const cgx = cx + 1, cgy = cy + 1;
  const pPtr = new Int32Array(fine.nNodes + 1);
  const idx: number[] = [];
  const wts: number[] = [];
  const I = [0, 0], Wi = [0, 0], J = [0, 0], Wj = [0, 0], K = [0, 0], Wk = [0, 0];
  // penalty blocks are lumped onto coarse nodes with the interpolation weights (row-sum lumping)
  const penOf = new Int32Array(fine.nNodes).fill(-1);
  for (let i = 0; i < fine.penNode.length; i++) penOf[fine.penNode[i]] = i;
  const coarsePen = new Map<number, Float64Array>();
  const split = (f: number, out: number[], w: number[]): number => {
    if ((f & 1) === 0) { out[0] = f >> 1; w[0] = 1; return 1; }
    out[0] = (f - 1) >> 1; out[1] = (f + 1) >> 1; w[0] = 0.5; w[1] = 0.5; return 2;
  };
  for (let n = 0; n < fine.nNodes; n++) {
    const g = fine.nodeGrid[n];
    const i = g % fgx, j = Math.floor(g / fgx) % fgy, k = Math.floor(g / (fgx * fgy));
    const ni = split(i, I, Wi), nj = split(j, J, Wj), nk = split(k, K, Wk);
    const fixedHere = [fine.fixed[n * 3], fine.fixed[n * 3 + 1], fine.fixed[n * 3 + 2]];
    for (let c = 0; c < nk; c++)
      for (let b = 0; b < nj; b++)
        for (let a = 0; a < ni; a++) {
          const cg = I[a] + cgx * (J[b] + cgy * K[c]);
          const cn = coarse.gridToNode[cg];
          if (cn < 0) throw new Error('coarsen: missing coarse node');
          idx.push(cn);
          wts.push(Wi[a] * Wj[b] * Wk[c]);
          for (let d = 0; d < 3; d++) if (fixedHere[d]) coarse.fixed[cn * 3 + d] = 1;
          const pi = penOf[n];
          if (pi >= 0) {
            let blk = coarsePen.get(cn);
            if (!blk) coarsePen.set(cn, (blk = new Float64Array(6)));
            const w = Wi[a] * Wj[b] * Wk[c];
            for (let q = 0; q < 6; q++) blk[q] += w * fine.penS[pi * 6 + q];
          }
        }
    pPtr[n + 1] = idx.length;
  }
  fine.pPtr = pPtr;
  fine.pIdx = Int32Array.from(idx);
  fine.pW = Float64Array.from(wts);
  setPenalty(coarse, coarsePen);
  computeDiag(coarse);
  return coarse;
}

const coarseCellMap = new WeakMap<Level, Int32Array>();

/**
 * The element weights of the finest level changed (topology optimisation): the coarse levels get the averaged
 * weights again (as in coarsen), their diagonals, smoother bounds and the coarsest factorisation are renewed.
 * The weights must stay > 0 (the element sets of the levels do not change). Writes into the existing elW arrays,
 * so threads that share them (MatvecPool) see the new values.
 */
export function reweightHierarchy(levels: Level[]): void {
  computeDiag(levels[0]);
  levels[0].lmax = estimateLmax(levels[0]);
  if (levels.length > 1 && levels[1].Kel) {
    for (let l = 1; l < levels.length; l++) {
      galerkinLevel(levels[l - 1], levels[l]);
      computeDiag(levels[l]);
      levels[l].lmax = estimateLmax(levels[l]);
      if (levels[l].chol) factorCoarsest(levels[l]);
    }
    return;
  }
  for (let l = 1; l < levels.length; l++) {
    const fine = levels[l - 1], coarse = levels[l];
    let map = coarseCellMap.get(coarse);
    if (!map) {
      map = new Int32Array(coarse.nx * coarse.ny * coarse.nz).fill(-1);
      for (let e = 0; e < coarse.nEl; e++) map[coarse.elCell[e]] = e;
      coarseCellMap.set(coarse, map);
    }
    const w = coarse.elW!;
    w.fill(0);
    const fnx = fine.nx, fny = fine.ny, cx = coarse.nx, cy = coarse.ny;
    for (let e = 0; e < fine.nEl; e++) {
      const c = fine.elCell[e];
      const i = c % fnx, j = Math.floor(c / fnx) % fny, k = Math.floor(c / (fnx * fny));
      w[map[(i >> 1) + cx * ((j >> 1) + cy * (k >> 1))]] += (fine.elW ? fine.elW[e] : 1) / 8;
    }
    computeDiag(coarse);
    coarse.lmax = estimateLmax(coarse);
    if (coarse.chol) factorCoarsest(coarse);
  }
}

/** Dense Cholesky of the coarsest level (singular pivots are pinned). */
export function factorCoarsest(L: Level): void {
  const n = L.nNodes * 3;
  const A = new Float64Array(n * n);
  const { Ke, elNodes, elW, nEl, fixed, Kel } = L;
  for (let e = 0; e < nEl; e++) {
    const w = elW ? elW[e] : 1;
    const M = Kel ? Kel.subarray(e * 576, e * 576 + 576) : Ke, wm = Kel ? 1 : w;
    for (let a = 0; a < 24; a++) {
      const ga = elNodes[e * 8 + ((a / 3) | 0)] * 3 + (a % 3);
      if (fixed[ga]) continue;
      for (let b = 0; b < 24; b++) {
        const gb = elNodes[e * 8 + ((b / 3) | 0)] * 3 + (b % 3);
        if (fixed[gb]) continue;
        A[ga * n + gb] += wm * M[a * 24 + b];
      }
    }
  }
  const SI = [[0, 3, 5], [3, 1, 4], [5, 4, 2]];
  for (let i = 0; i < L.penNode.length; i++) {
    const n3 = L.penNode[i] * 3;
    for (let a = 0; a < 3; a++)
      for (let b = 0; b < 3; b++) {
        if (fixed[n3 + a] || fixed[n3 + b]) continue;
        A[(n3 + a) * n + n3 + b] += L.penS[i * 6 + SI[a][b]];
      }
  }
  let maxd = 0;
  for (let i = 0; i < n; i++) maxd = Math.max(maxd, A[i * n + i]);
  for (let i = 0; i < n; i++) if (fixed[i] || A[i * n + i] === 0) A[i * n + i] = maxd || 1;
  // in-place lower Cholesky
  for (let j = 0; j < n; j++) {
    let s = A[j * n + j];
    for (let k = 0; k < j; k++) s -= A[j * n + k] * A[j * n + k];
    if (s <= 1e-10 * maxd) {
      // rigid / mechanism mode: pin it
      s = maxd;
      for (let k = 0; k < j; k++) A[j * n + k] = 0;
    }
    const d = Math.sqrt(s);
    A[j * n + j] = d;
    for (let i = j + 1; i < n; i++) {
      let t = A[i * n + j];
      for (let k = 0; k < j; k++) t -= A[i * n + k] * A[j * n + k];
      A[i * n + j] = t / d;
    }
  }
  L.chol = A;
}

function cholSolve(L: Level, b: Float64Array, x: Float64Array): void {
  const A = L.chol!;
  const n = b.length;
  for (let i = 0; i < n; i++) {
    let s = b[i];
    for (let k = 0; k < i; k++) s -= A[i * n + k] * x[k];
    x[i] = s / A[i * n + i];
  }
  for (let i = n - 1; i >= 0; i--) {
    let s = x[i];
    for (let k = i + 1; k < n; k++) s -= A[k * n + i] * x[k];
    x[i] = s / A[i * n + i];
  }
  for (let i = 0; i < n; i++) if (L.fixed[i]) x[i] = 0;
}

export const COARSEST_MAX_DOFS = 900;
const DENSE_MAX_DOFS = 2400;

/** Build the multigrid hierarchy from a fine level whose `fixed` is already set. */
/** corner offsets of the local nodes (hex8.NODE_SIGNS order) */
const CORNER = [[0, 0, 0], [1, 0, 0], [1, 1, 0], [0, 1, 0], [0, 0, 1], [1, 0, 1], [1, 1, 1], [0, 1, 1]];
/** trilinear interpolation of a child's 8 nodes from its parent's 8 corners, per child position (8×8 each) */
const CHILD_P: Float64Array[] = CORNER.map((pos) => {
  const P = new Float64Array(64);
  for (let i = 0; i < 8; i++)
    for (let j = 0; j < 8; j++) {
      let w = 1;
      for (let d = 0; d < 3; d++) { const t = (pos[d] + CORNER[i][d]) / 2; w *= CORNER[j][d] ? t : 1 - t; }
      P[i * 8 + j] = w;
    }
  return P;
});

/** Pᵀ K P for one child: K (24x24) of the child, added with factor f into out (24x24) of the parent */
function addGalerkin(K: Float64Array, ko: number, P: Float64Array, f: number, out: Float64Array, oo: number, T: Float64Array): void {
  // T = K P (per displacement component)
  for (let r = 0; r < 24; r++)
    for (let J = 0; J < 8; J++)
      for (let d = 0; d < 3; d++) {
        let v = 0;
        for (let k = 0; k < 8; k++) { const p = P[k * 8 + J]; if (p !== 0) v += K[ko + r * 24 + k * 3 + d] * p; }
        T[r * 24 + J * 3 + d] = v;
      }
  for (let I = 0; I < 8; I++)
    for (let d = 0; d < 3; d++)
      for (let c = 0; c < 24; c++) {
        let v = 0;
        for (let i = 0; i < 8; i++) { const p = P[i * 8 + I]; if (p !== 0) v += p * T[(i * 3 + d) * 24 + c]; }
        out[oo + (I * 3 + d) * 24 + c] += f * v;
      }
}

/** unit-weight child matrices of level 1: A_pos = Pᵀ K1 P per child position (cached per K1) */
const childUnitCache = new WeakMap<Float64Array, Float64Array>();
function childUnit(K1: Float64Array): Float64Array {
  let A = childUnitCache.get(K1);
  if (A) return A;
  A = new Float64Array(8 * 576);
  const T = new Float64Array(576);
  for (let p = 0; p < 8; p++) addGalerkin(K1, 0, CHILD_P[p], 1, A, p * 576, T);
  childUnitCache.set(K1, A);
  return A;
}

/** fine element → its parent element on the next level and its position in it (cached) */
const parentCache = new WeakMap<Level, { parent: Int32Array; pos: Uint8Array }>();
function parentsOf(fine: Level, coarse: Level): { parent: Int32Array; pos: Uint8Array } {
  let r = parentCache.get(fine);
  if (r) return r;
  const map = new Int32Array(coarse.nx * coarse.ny * coarse.nz).fill(-1);
  for (let e = 0; e < coarse.nEl; e++) map[coarse.elCell[e]] = e;
  const parent = new Int32Array(fine.nEl), pos = new Uint8Array(fine.nEl);
  const fnx = fine.nx, fny = fine.ny, cx = coarse.nx, cy = coarse.ny;
  for (let e = 0; e < fine.nEl; e++) {
    const c = fine.elCell[e];
    const i = c % fnx, j = Math.floor(c / fnx) % fny, k = Math.floor(c / (fnx * fny));
    parent[e] = map[(i >> 1) + cx * ((j >> 1) + cy * (k >> 1))];
    const a = i & 1, b = j & 1, z = k & 1;
    pos[e] = CORNER.findIndex((q) => q[0] === a && q[1] === b && q[2] === z);
  }
  r = { parent, pos };
  parentCache.set(fine, r);
  return r;
}

/** Galerkin element matrices of `coarse` from the (weighted or Galerkin) element matrices of `fine` */
function galerkinLevel(fine: Level, coarse: Level): void {
  const Kel = coarse.Kel ?? (coarse.Kel = kelStorage(coarse));
  Kel.fill(0);
  const { parent, pos } = parentsOf(fine, coarse);
  if (fine.Kel) {
    const T = new Float64Array(576);
    for (let e = 0; e < fine.nEl; e++) addGalerkin(fine.Kel, e * 576, CHILD_P[pos[e]], 1, Kel, parent[e] * 576, T);
  } else {
    const A = childUnit(fine.K1), w = fine.elW;
    for (let e = 0; e < fine.nEl; e++) {
      const f = fine.scale * (w ? w[e] : 1), o = parent[e] * 576, ao = pos[e] * 576;
      for (let q = 0; q < 576; q++) Kel[o + q] += f * A[ao + q];
    }
  }
}

/**
 * Switches the coarse levels to Galerkin operators Pᵀ K P (element by element, exact for the trilinear
 * prolongation of the V-cycle). The averaged weights of coarsen() describe thin members badly when the densities
 * jump by 10⁹ (topology optimisation); the Galerkin levels keep the stiffness the fine level actually has.
 * Coarse levels then run on this thread (they are ≤ 1/8 of the work).
 */
export function useGalerkin(levels: Level[]): void {
  for (let l = 1; l < levels.length; l++) levels[l].par = undefined;
  for (let l = 1; l < levels.length; l++) {
    galerkinLevel(levels[l - 1], levels[l]);
    computeDiag(levels[l]);
    levels[l].lmax = estimateLmax(levels[l]);
    if (levels[l].chol || (l === levels.length - 1 && levels[l].nNodes * 3 <= DENSE_MAX_DOFS)) factorCoarsest(levels[l]);
  }
}

/** y = K x with one stored matrix per element (unrolled like kernelFor; plain loop if code generation is blocked) */
type KelKernel = (en: Int32Array, K: Float64Array, nEl: number, x: Float64Array, y: Float64Array) => void;
let kelKernel: KelKernel | null = null;
function makeKelKernel(): KelKernel {
  try {
    const lines: string[] = ['for (let e = 0; e < nEl; e++) {', ' const o = e * 8, m = e * 576;'];
    for (let a = 0; a < 8; a++) lines.push(` const n${a} = en[o + ${a}] * 3;`);
    for (let a = 0; a < 8; a++) for (let d = 0; d < 3; d++) lines.push(` const x${a * 3 + d} = x[n${a} + ${d}];`);
    for (let r = 0; r < 24; r++) {
      const terms: string[] = [];
      for (let c = 0; c < 24; c++) terms.push(`K[m + ${r * 24 + c}] * x${c}`);
      lines.push(` y[n${(r / 3) | 0} + ${r % 3}] += ${terms.join(' + ')};`);
    }
    lines.push('}');
    return new Function('en', 'K', 'nEl', 'x', 'y', lines.join('\n')) as KelKernel;
  } catch {
    return (en, K, nEl, x, y) => {
      const xe = new Float64Array(24), dof = new Int32Array(24);
      for (let e = 0; e < nEl; e++) {
        for (let a = 0; a < 8; a++) {
          const n3 = en[e * 8 + a] * 3;
          for (let d = 0; d < 3; d++) { dof[a * 3 + d] = n3 + d; xe[a * 3 + d] = x[n3 + d]; }
        }
        for (let r = 0; r < 24; r++) {
          let v = 0;
          for (let c = 0; c < 24; c++) v += K[e * 576 + r * 24 + c] * xe[c];
          y[dof[r]] += v;
        }
      }
    };
  }
}
/**
 * WebAssembly Galerkin kernel of a level: its element matrices live in the module's memory (galerkinLevel writes
 * them there), x and y are copied in and out per product.
 */
type WasmKel = { k: WasmKelKernel; en: number; K: number; x: number; y: number; Kel: Float64Array; X: Float64Array; Y: Float64Array };
const wasmKels = new WeakMap<Level, WasmKel>();
function kelStorage(L: Level): Float64Array {
  if (wasmOn && L.nEl >= WASM_MIN_ELEMENTS / 8) {
    const nDof = L.nNodes * 3, en = 0, K = L.nEl * 32, x = K + L.nEl * 4608, y = x + nDof * 8;
    const k = wasmKelKernel(y + nDof * 8);
    if (k) {
      const buf = k.memory.buffer;
      new Int32Array(buf, en, L.nEl * 8).set(L.elNodes);
      const c: WasmKel = { k, en, K, x, y, Kel: new Float64Array(buf, K, L.nEl * 576), X: new Float64Array(buf, x, nDof), Y: new Float64Array(buf, y, nDof) };
      wasmKels.set(L, c);
      return c.Kel;
    }
  }
  return new Float64Array(L.nEl * 576);
}
function kelMatvec(L: Level, x: Float64Array, y: Float64Array): void {
  const c = wasmKels.get(L);
  if (c && c.Kel === L.Kel && wasmOn) {
    c.X.set(x);
    c.Y.fill(0);
    c.k.run(c.en, c.K, 0, L.nEl, c.x, c.y);
    y.set(c.Y);
    return;
  }
  y.fill(0);
  (kelKernel ??= makeKelKernel())(L.elNodes, L.Kel!, L.nEl, x, y);
}

export function buildHierarchy(fine: Level, Ke1: Float64Array, E: number, pool?: MatvecPool): Level[] {
  computeDiag(fine);
  const levels = [fine];
  let cur = fine;
  while (cur.nNodes * 3 > COARSEST_MAX_DOFS && levels.length < 12) {
    if (cur.nx <= 1 && cur.ny <= 1 && cur.nz <= 1) break;
    const next = coarsen(cur, Ke1, E);
    if (next.nNodes >= cur.nNodes) break;
    levels.push(next);
    cur = next;
  }
  pool?.attach(levels);
  for (const L of levels) L.lmax = estimateLmax(L);
  if (cur.nNodes * 3 <= DENSE_MAX_DOFS) factorCoarsest(cur);
  return levels;
}

const CHEB_DEGREE = 3;

/** Power iteration estimate of the largest eigenvalue of D^-1 K. */
export function estimateLmax(L: Level, iters = 12): number {
  const n = L.nNodes * 3;
  const x = new Float64Array(n), y = new Float64Array(n);
  let seed = 12345;
  for (let i = 0; i < n; i++) {
    seed = (seed * 1103515245 + 12345) & 0x7fffffff;
    x[i] = L.fixed[i] ? 0 : seed / 0x7fffffff - 0.5;
  }
  let lam = 1;
  for (let it = 0; it < iters; it++) {
    let nx = 0;
    for (let i = 0; i < n; i++) nx += x[i] * x[i];
    nx = Math.sqrt(nx);
    if (nx === 0) return 1;
    for (let i = 0; i < n; i++) x[i] /= nx;
    matvec(L, x, y);
    let num = 0;
    for (let i = 0; i < n; i++) {
      y[i] /= L.diag[i];
      num += y[i] * x[i] * L.diag[i];
    }
    // Rayleigh quotient in the D-inner product
    let den = 0;
    for (let i = 0; i < n; i++) den += x[i] * x[i] * L.diag[i];
    lam = num / den;
    x.set(y);
  }
  return lam;
}
interface Work {
  r: Float64Array;
  t: Float64Array;
  d: Float64Array;
  z: Float64Array;
  rc?: Float64Array;
  ec?: Float64Array;
}

function makeWork(levels: Level[]): Work[] {
  return levels.map((L, l) => ({
    r: new Float64Array(L.nNodes * 3),
    t: new Float64Array(L.nNodes * 3),
    d: new Float64Array(L.nNodes * 3),
    z: new Float64Array(L.nNodes * 3),
    rc: l + 1 < levels.length ? new Float64Array(levels[l + 1].nNodes * 3) : undefined,
    ec: l + 1 < levels.length ? new Float64Array(levels[l + 1].nNodes * 3) : undefined,
  }));
}

/**
 * Chebyshev smoother for D^-1 K on [lmax/30, 1.1 lmax]. Improves x towards K^-1 b.
 * If zeroStart, x is overwritten (treated as 0).
 */
function chebyshev(L: Level, W: Work, b: Float64Array, x: Float64Array, degree: number, zeroStart: boolean) {
  const { diag, fixed } = L;
  const n = x.length;
  const hi = 1.1 * L.lmax, lo = hi / 30;
  const theta = (hi + lo) / 2, delta = (hi - lo) / 2;
  const sigma = theta / delta;
  let rho = 1 / sigma;
  const r = W.z, d = W.d, t = W.t;
  if (zeroStart) {
    x.fill(0);
    for (let i = 0; i < n; i++) r[i] = fixed[i] ? 0 : b[i] / diag[i];
  } else {
    matvec(L, x, t);
    for (let i = 0; i < n; i++) r[i] = fixed[i] ? 0 : (b[i] - t[i]) / diag[i];
  }
  for (let i = 0; i < n; i++) d[i] = r[i] / theta;
  for (let k = 1; k <= degree; k++) {
    for (let i = 0; i < n; i++) x[i] += d[i];
    if (k === degree) break;
    matvec(L, d, t);
    for (let i = 0; i < n; i++) r[i] -= fixed[i] ? 0 : t[i] / diag[i];
    const rhoNew = 1 / (2 * sigma - rho);
    const c1 = rhoNew * rho, c2 = (2 * rhoNew) / delta;
    for (let i = 0; i < n; i++) d[i] = c1 * d[i] + c2 * r[i];
    rho = rhoNew;
  }
}

/** Symmetric V-cycle: x ≈ K^-1 b on level l. */
function vcycle(levels: Level[], work: Work[], l: number, b: Float64Array, x: Float64Array): void {
  const L = levels[l];
  const W = work[l];
  if (l === levels.length - 1) {
    if (L.chol) {
      cholSolve(L, b, x);
    } else {
      chebyshev(L, W, b, x, 12, true);
    }
    return;
  }
  chebyshev(L, W, b, x, CHEB_DEGREE, true);
  // residual
  matvec(L, x, W.t);
  const r = W.r;
  for (let i = 0; i < r.length; i++) r[i] = L.fixed[i] ? 0 : b[i] - W.t[i];
  // restrict: rc = P^T r
  const C = levels[l + 1];
  const rc = W.rc!, ec = W.ec!;
  rc.fill(0);
  const { pPtr, pIdx, pW } = L;
  for (let n = 0; n < L.nNodes; n++) {
    const r0 = r[n * 3], r1 = r[n * 3 + 1], r2 = r[n * 3 + 2];
    for (let q = pPtr![n]; q < pPtr![n + 1]; q++) {
      const c3 = pIdx![q] * 3, w = pW![q];
      rc[c3] += w * r0; rc[c3 + 1] += w * r1; rc[c3 + 2] += w * r2;
    }
  }
  for (let i = 0; i < rc.length; i++) if (C.fixed[i]) rc[i] = 0;
  vcycle(levels, work, l + 1, rc, ec);
  // prolongate correction
  for (let n = 0; n < L.nNodes; n++) {
    let e0 = 0, e1 = 0, e2 = 0;
    for (let q = pPtr![n]; q < pPtr![n + 1]; q++) {
      const c3 = pIdx![q] * 3, w = pW![q];
      e0 += w * ec[c3]; e1 += w * ec[c3 + 1]; e2 += w * ec[c3 + 2];
    }
    const n3 = n * 3;
    if (!L.fixed[n3]) x[n3] += e0;
    if (!L.fixed[n3 + 1]) x[n3 + 1] += e1;
    if (!L.fixed[n3 + 2]) x[n3 + 2] += e2;
  }
  // post-smoothing (same polynomial keeps the preconditioner symmetric)
  chebyshev(L, W, b, x, CHEB_DEGREE, false);
}

/** One symmetric V-cycle z ≈ K⁻¹ r as a reusable preconditioner (non-linear analysis). */
export function vcyclePreconditioner(levels: Level[]): (r: Float64Array, z: Float64Array) => void {
  const work = makeWork(levels);
  return (r, z) => vcycle(levels, work, 0, r, z);
}

export interface SolveResult {
  u: Float64Array;
  iterations: number;
  relResidual: number;
  converged: boolean;
}

export interface SolveOptions {
  tol?: number;
  maxIter?: number;
  onIteration?: (it: number, relRes: number) => void;
  /** start value (warm start, e.g. the previous design in an optimisation); the tolerance stays relative to ‖f‖ */
  x0?: Float64Array;
}

/** Preconditioned CG on the finest level with multigrid V-cycle preconditioner. */
export function solvePCG(levels: Level[], f: Float64Array, opts: SolveOptions = {}): SolveResult {
  const tol = opts.tol ?? 1e-8;
  const maxIter = opts.maxIter ?? 2000;
  const L = levels[0];
  const n = L.nNodes * 3;
  const work = makeWork(levels);
  const u = new Float64Array(n);
  const r = Float64Array.from(f);
  for (let i = 0; i < n; i++) if (L.fixed[i]) r[i] = 0;
  const z = new Float64Array(n), p = new Float64Array(n), q = new Float64Array(n);
  const dot = (a: Float64Array, b: Float64Array) => {
    let s = 0;
    for (let i = 0; i < n; i++) s += a[i] * b[i];
    return s;
  };
  const bnorm = Math.sqrt(dot(r, r));
  if (bnorm === 0) return { u, iterations: 0, relResidual: 0, converged: true };
  if (opts.x0) {
    for (let i = 0; i < n; i++) u[i] = L.fixed[i] ? 0 : opts.x0[i];
    matvec(L, u, q);
    for (let i = 0; i < n; i++) r[i] -= q[i];
    if (Math.sqrt(dot(r, r)) / bnorm < tol) return { u, iterations: 0, relResidual: Math.sqrt(dot(r, r)) / bnorm, converged: true };
  }
  vcycle(levels, work, 0, r, z);
  p.set(z);
  let rz = dot(r, z);
  let rel = 1;
  let it = 0;
  for (it = 1; it <= maxIter; it++) {
    matvec(L, p, q);
    const pq = dot(p, q);
    if (!(pq > 0)) break; // breakdown (singular system)
    const alpha = rz / pq;
    for (let i = 0; i < n; i++) {
      u[i] += alpha * p[i];
      r[i] -= alpha * q[i];
    }
    rel = Math.sqrt(dot(r, r)) / bnorm;
    opts.onIteration?.(it, rel);
    if (rel < tol) break;
    vcycle(levels, work, 0, r, z);
    const rzNew = dot(r, z);
    const beta = rzNew / rz;
    rz = rzNew;
    for (let i = 0; i < n; i++) p[i] = z[i] + beta * p[i];
  }
  return { u, iterations: Math.min(it, maxIter), relResidual: rel, converged: rel < tol };
}

/** Solve the small dense SPD system A X = B (A k×k, B k×m, row-major) by Cholesky; null if A is not positive. */
function smallCholSolve(A: Float64Array, B: Float64Array, k: number, m: number): Float64Array | null {
  const L = new Float64Array(k * k);
  for (let i = 0; i < k; i++)
    for (let j = 0; j <= i; j++) {
      let s = A[i * k + j];
      for (let p = 0; p < j; p++) s -= L[i * k + p] * L[j * k + p];
      if (i === j) {
        // relative pivot test: a nearly dependent search direction makes the block step meaningless
        if (!(s > 1e-12 * Math.abs(A[i * k + i]))) return null;
        L[i * k + i] = Math.sqrt(s);
      } else L[i * k + j] = s / L[j * k + j];
    }
  const X = new Float64Array(k * m);
  for (let c = 0; c < m; c++) {
    for (let i = 0; i < k; i++) {
      let s = B[i * m + c];
      for (let p = 0; p < i; p++) s -= L[i * k + p] * X[p * m + c];
      X[i * m + c] = s / L[i * k + i];
    }
    for (let i = k - 1; i >= 0; i--) {
      let s = X[i * m + c];
      for (let p = i + 1; p < k; p++) s -= L[p * k + i] * X[p * m + c];
      X[i * m + c] = s / L[i * k + i];
    }
  }
  return X;
}

/**
 * Block PCG (O'Leary) for several right-hand sides at once (review D1.4): all columns share one search space, so
 * each column needs fewer iterations than alone. On breakdown (nearly dependent directions) the remaining
 * residuals are finished one by one with solvePCG.
 */
export function solveBlockPCG(levels: Level[], F: Float64Array[], opts: SolveOptions = {}): SolveResult[] {
  const k = F.length;
  if (k === 1) return [solvePCG(levels, F[0], opts)];
  const tol = opts.tol ?? 1e-8;
  const maxIter = opts.maxIter ?? 2000;
  const L = levels[0];
  const n = L.nNodes * 3;
  const work = makeWork(levels);
  const dot = (a: Float64Array, b: Float64Array) => {
    let s = 0;
    for (let i = 0; i < n; i++) s += a[i] * b[i];
    return s;
  };
  const X = F.map(() => new Float64Array(n));
  const R = F.map((f) => {
    const r = Float64Array.from(f);
    for (let i = 0; i < n; i++) if (L.fixed[i]) r[i] = 0;
    return r;
  });
  const bn = R.map((r) => Math.sqrt(dot(r, r)));
  const rel: number[] = bn.map((b) => (b === 0 ? 0 : 1));
  const Z = F.map(() => new Float64Array(n));
  const P = F.map(() => new Float64Array(n));
  const Q = F.map(() => new Float64Array(n));
  const tmp = F.map(() => new Float64Array(n));
  for (let j = 0; j < k; j++) {
    vcycle(levels, work, 0, R[j], Z[j]);
    P[j].set(Z[j]);
  }
  let it = 0;
  let broke = false;
  const PtQ = new Float64Array(k * k), PtR = new Float64Array(k * k), QtZ = new Float64Array(k * k);
  for (it = 1; it <= maxIter; it++) {
    for (let j = 0; j < k; j++) matvec(L, P[j], Q[j]);
    for (let a = 0; a < k; a++)
      for (let b = 0; b < k; b++) {
        if (b >= a) PtQ[a * k + b] = PtQ[b * k + a] = dot(P[a], Q[b]);
        PtR[a * k + b] = dot(P[a], R[b]);
      }
    const alpha = smallCholSolve(PtQ, PtR, k, k);
    if (!alpha) { broke = true; break; }
    for (let b = 0; b < k; b++) {
      const x = X[b], r = R[b];
      for (let a = 0; a < k; a++) {
        const c = alpha[a * k + b];
        if (c === 0) continue;
        const p = P[a], q = Q[a];
        for (let i = 0; i < n; i++) { x[i] += c * p[i]; r[i] -= c * q[i]; }
      }
      rel[b] = bn[b] === 0 ? 0 : Math.sqrt(dot(r, r)) / bn[b];
    }
    const worst = Math.max(...rel);
    opts.onIteration?.(it, worst);
    if (worst < tol) break;
    for (let j = 0; j < k; j++) vcycle(levels, work, 0, R[j], Z[j]);
    for (let a = 0; a < k; a++) for (let b = 0; b < k; b++) QtZ[a * k + b] = -dot(Q[a], Z[b]);
    const beta = smallCholSolve(PtQ, QtZ, k, k)!;
    for (let b = 0; b < k; b++) {
      const t = tmp[b];
      t.set(Z[b]);
      for (let a = 0; a < k; a++) {
        const c = beta[a * k + b];
        if (c === 0) continue;
        const p = P[a];
        for (let i = 0; i < n; i++) t[i] += c * p[i];
      }
    }
    for (let b = 0; b < k; b++) P[b].set(tmp[b]);
  }
  const iterations = Math.min(it, maxIter);
  return X.map((x, j) => {
    if (!broke || rel[j] < tol) return { u: x, iterations, relResidual: rel[j], converged: rel[j] < tol };
    // finish this column alone: K d = r, x += d
    const s = solvePCG(levels, R[j], { tol: tol / Math.max(rel[j], tol), maxIter, onIteration: opts.onIteration });
    for (let i = 0; i < n; i++) x[i] += s.u[i];
    const relNew = s.relResidual * rel[j];
    return { u: x, iterations: iterations + s.iterations, relResidual: relNew, converged: relNew < tol };
  });
}
