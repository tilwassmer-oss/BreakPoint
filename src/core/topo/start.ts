/**
 * Start field of the topology optimisation and density fields carried between grids (generative design, phase 2).
 *
 * - 'uniform': every design voxel starts at the share of material (the classic start).
 * - 'noise': seeded random field (mulberry32), smoothed with a Gaussian of the given length, scaled to the given
 *   amplitude around the share of material and shifted back so that the start volume is unchanged.
 * - 'field': densities of an earlier result (any grid over the same part), resampled trilinearly at the element
 *   centres in world coordinates; "Von hier weiter" starts from a proposal with a sharper projection (betaStart).
 *
 * The same resampling gives the reference designs of the similarity penalty and the common grid of the clustering.
 */
import type { Vec3 } from '../mesh';
import { GaussFilter, TAG_DESIGN, TAG_KEEP, TAG_VOID } from './pipeline';

export interface DensityField {
  grid: { nx: number; ny: number; nz: number; h: number; origin: Vec3 };
  elCell: Int32Array;
  rho: ArrayLike<number>;
}

export type StartField =
  | { kind: 'uniform' }
  | { kind: 'noise'; seed: number; amplitude: number; length: number }
  | { kind: 'field'; field: DensityField; betaStart?: number };

/** small, fast, seeded PRNG (Tommy Ettinger's mulberry32): the same seed gives the same field everywhere */
export function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** the field's value at world point p: trilinear between cell centres; cells without an element count as void */
export function sampler(f: DensityField): (p: Vec3) => number {
  const { nx, ny, nz, h, origin } = f.grid;
  const dense = new Float64Array(nx * ny * nz);
  for (let e = 0; e < f.elCell.length; e++) dense[f.elCell[e]] = f.rho[e];
  const at = (i: number, j: number, k: number) => (i < 0 || j < 0 || k < 0 || i >= nx || j >= ny || k >= nz ? 0 : dense[i + nx * (j + ny * k)]);
  return (p) => {
    const u = (p[0] - origin[0]) / h - 0.5, v = (p[1] - origin[1]) / h - 0.5, w = (p[2] - origin[2]) / h - 0.5;
    const i = Math.floor(u), j = Math.floor(v), k = Math.floor(w);
    const a = u - i, b = v - j, c = w - k;
    let s = 0;
    for (let dk = 0; dk < 2; dk++) for (let dj = 0; dj < 2; dj++) for (let di = 0; di < 2; di++) {
      const wt = (di ? a : 1 - a) * (dj ? b : 1 - b) * (dk ? c : 1 - c);
      if (wt) s += wt * at(i + di, j + dj, k + dk);
    }
    return s;
  };
}

/** a field resampled at the element centres of another grid */
export function resample(src: DensityField, grid: DensityField['grid'], elCell: Int32Array): Float64Array {
  const f = sampler(src);
  const { nx, ny, h, origin } = grid;
  const out = new Float64Array(elCell.length);
  for (let e = 0; e < elCell.length; e++) {
    const c = elCell[e];
    const i = c % nx, j = Math.floor(c / nx) % ny, k = Math.floor(c / (nx * ny));
    out[e] = f([origin[0] + (i + 0.5) * h, origin[1] + (j + 0.5) * h, origin[2] + (k + 0.5) * h]);
  }
  return out;
}

/**
 * Shift the design voxels so that Σ v_e x_e = target (bisection on the shift, values clipped to [lo, 1]); the
 * shape of the field stays, only its level moves.
 */
export function matchVolume(x: Float64Array, design: ArrayLike<number>, elVol: ArrayLike<number>, target: number, lo = 0): void {
  const base = Float64Array.from(design as ArrayLike<number>, (e) => x[e]);
  const vol = (s: number) => {
    let v = 0;
    for (let j = 0; j < base.length; j++) v += elVol[design[j]] * Math.min(1, Math.max(lo, base[j] + s));
    return v;
  };
  let a = -1, b = 1;
  for (let it = 0; it < 60; it++) {
    const m = 0.5 * (a + b);
    if (vol(m) > target) b = m; else a = m;
  }
  const s = 0.5 * (a + b);
  for (let j = 0; j < base.length; j++) x[design[j]] = Math.min(1, Math.max(lo, base[j] + s));
}

/**
 * The start design x: keep voxels 1, keep-free 0, design voxels from the start field with the volume Σ v_e x0 over
 * the design voxels (x0 = share of material in mode A, 0.5 in mode B).
 */
export function startDesign(grid: DensityField['grid'], elCell: Int32Array, tags: Uint8Array, elVol: ArrayLike<number>,
  x0: number, start: StartField = { kind: 'uniform' }): Float64Array {
  const n = elCell.length;
  const x = new Float64Array(n);
  const design: number[] = [];
  let vDesign = 0;
  for (let e = 0; e < n; e++) {
    x[e] = tags[e] === TAG_KEEP ? 1 : tags[e] === TAG_VOID ? 0 : x0;
    if (tags[e] === TAG_DESIGN) { design.push(e); vDesign += elVol[e]; }
  }
  if (start.kind === 'uniform' || !design.length) return x;
  if (start.kind === 'noise') {
    const rnd = mulberry32(start.seed);
    const raw = new Float64Array(n);
    for (let e = 0; e < n; e++) raw[e] = rnd() - 0.5;
    const sm = new Float64Array(n);
    new GaussFilter(grid.nx, grid.ny, grid.nz, elCell, Math.max(0, start.length / grid.h)).forward(raw, sm);
    // unit standard deviation over the design voxels, then the amplitude
    let m = 0, q = 0;
    for (const e of design) m += sm[e];
    m /= design.length;
    for (const e of design) q += (sm[e] - m) ** 2;
    const sd = Math.sqrt(q / design.length) || 1;
    for (const e of design) x[e] = x0 + (start.amplitude * (sm[e] - m)) / sd;
  } else {
    const r = resample(start.field, grid, elCell);
    for (const e of design) x[e] = r[e];
  }
  matchVolume(x, design, elVol, x0 * vDesign, 0);
  return x;
}

/**
 * Overlap of a design with reference designs: S_j = Σ v_e ρ̄_e q_je / Σ v_e q_je, the share of reference j's
 * material that the design covers (1 = it contains all of it). With its gradient ∂S_j/∂ρ̄_e = v_e q_je / Σ v q_j.
 */
export function overlap(rho: ArrayLike<number>, refs: Float64Array[], elVol: ArrayLike<number>): { s: number[]; ds: Float64Array[] } {
  const s: number[] = [], ds: Float64Array[] = [];
  for (const q of refs) {
    let num = 0, den = 0;
    for (let e = 0; e < q.length; e++) { num += elVol[e] * rho[e] * q[e]; den += elVol[e] * q[e]; }
    den = Math.max(den, 1e-12);
    s.push(num / den);
    ds.push(Float64Array.from(q, (qe, e) => (elVol[e] * qe) / den));
  }
  return { s, ds };
}
