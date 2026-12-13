/**
 * Design set-up of the generative design (v2, phase 2): design space, keep (tag 2) and keep-free (tag 3) zones,
 * symmetry and load-case weights. Turns the set-up into element tags on the analysis grid and into mirror groups.
 * The set-up is plain data (stored in the project file, block `designSetup`).
 */
import { boxMesh, cylinderFit, meshBBox, type TriMesh, type Vec3 } from '../mesh';
import { cellFractions, type VoxelGrid } from '../voxelize';
import { TAG_DESIGN, TAG_KEEP, TAG_VOID } from './pipeline';

/** keep-free shape, placed in the viewer (mm, model coordinates) */
export type AvoidShape =
  | { kind: 'box'; center: Vec3; size: Vec3; /** rotation as Euler angles XYZ, radians */ rot?: Vec3 }
  | { kind: 'cyl'; center: Vec3; radius: number; height: number; rot?: Vec3 };

export interface TopoSetup {
  /** objective: A 'stiff' (stiffest part for a share of material), B 'light' (least material for a safety factor) */
  mode: 'stiff' | 'light';
  /** share of the material of the design space (mode A) */
  volume: number;
  /** safety factor to reach (mode B) */
  sfTarget: number;
  /** smallest member thickness, mm (null: max(3·h, 1.5 mm)) */
  rMin: number | null;
  /** weight per load case (index = case), default 1 */
  weights: number[];
  /** design space: the part only, its bounding box grown by `offset` mm, or the part united with an extra body */
  space: { kind: 'part' } | { kind: 'box'; offset: number; /** explicit bounds (mm); absent: the part's bounding box grown by offset */ min?: Vec3; max?: Vec3 }
    | { kind: 'body'; name: string; mesh: TriMesh };
  keep: {
    /** zone around supports and loads */
    auto: boolean;
    /** its thickness in mm (null: one voxel, as in stage 1) */
    autoThickness: number | null;
    /** picked faces and the thickness of the zone below them, mm */
    faces: { triangles: number[]; thickness: number }[];
    /** keep the whole original surface */
    surface: boolean;
    /** keep the whole original part solid (design from nothing: the connectors) */
    part?: boolean;
  };
  avoid: {
    shapes: AvoidShape[];
    bodies: { name: string; mesh: TriMesh }[];
    /** free space in front of the support and load faces, mm (bores, mating faces); null / absent: none */
    clear?: number | null;
  };
  /** mirror planes through the centre of the design space, normal along x / y / z */
  symmetry: [boolean, boolean, boolean];
  /** printable without supports: build direction (axis, +1 / −1); members lean at most 45° (Langelaar filter) */
  overhang?: { axis: 0 | 1 | 2; up: 1 | -1 } | null;
}

export function defaultTopoSetup(volume = 0.4): TopoSetup {
  return {
    mode: 'stiff', volume, sfTarget: 2, rMin: null, weights: [],
    space: { kind: 'part' },
    keep: { auto: true, autoThickness: null, faces: [], surface: false },
    avoid: { shapes: [], bodies: [] },
    symmetry: [false, false, false],
  };
}

/** a set-up read from a file: missing or broken fields get their defaults (old projects: mode A, auto keep only) */
export function migrateTopoSetup(raw: unknown, volume?: number): TopoSetup {
  const d = defaultTopoSetup(volume);
  if (!raw || typeof raw !== 'object') return d;
  const r = raw as Partial<TopoSetup>;
  const num = (v: unknown, lo: number, hi: number, def: number) => (typeof v === 'number' && Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : def);
  const out: TopoSetup = {
    ...d,
    mode: r.mode === 'light' ? 'light' : 'stiff',
    volume: num(r.volume, 0.05, 0.95, d.volume),
    sfTarget: num(r.sfTarget, 1, 20, d.sfTarget),
    rMin: typeof r.rMin === 'number' && r.rMin > 0 ? r.rMin : null,
    weights: Array.isArray(r.weights) ? r.weights.map((w) => num(w, 0, 100, 1)) : [],
    symmetry: Array.isArray(r.symmetry) && r.symmetry.length === 3 ? (r.symmetry.map(Boolean) as [boolean, boolean, boolean]) : d.symmetry,
  };
  const o = r.overhang as Record<string, unknown> | null | undefined;
  if (o && (o.axis === 0 || o.axis === 1 || o.axis === 2) && (o.up === 1 || o.up === -1)) out.overhang = { axis: o.axis, up: o.up };
  const s = r.space as TopoSetup['space'] | undefined;
  if (s?.kind === 'box') {
    out.space = { kind: 'box', offset: num(s.offset, 0, 1e4, 5) };
    const v3 = (x: unknown) => (Array.isArray(x) && x.length === 3 && x.every((q) => typeof q === 'number' && Number.isFinite(q)) ? (x.slice() as Vec3) : null);
    const lo = v3(s.min), hi = v3(s.max);
    if (lo && hi && [0, 1, 2].every((d) => hi[d] > lo[d])) { out.space.min = lo; out.space.max = hi; }
  }
  else if (s?.kind === 'body' && s.mesh?.positions && s.mesh.indices) out.space = { kind: 'body', name: String(s.name ?? ''), mesh: s.mesh };
  const k = r.keep as Partial<TopoSetup['keep']> | undefined;
  if (k) {
    out.keep = {
      auto: k.auto !== false,
      autoThickness: typeof k.autoThickness === 'number' && k.autoThickness > 0 ? k.autoThickness : null,
      faces: Array.isArray(k.faces) ? k.faces.filter((f) => f && f.triangles).map((f) => ({ triangles: Array.from(f.triangles), thickness: num(f.thickness, 0, 1e3, 1) })) : [],
      surface: !!k.surface,
      ...(k.part ? { part: true } : {}),
    };
  }
  const a = r.avoid as Partial<TopoSetup['avoid']> | undefined;
  if (a) {
    out.avoid = {
      shapes: Array.isArray(a.shapes) ? a.shapes.filter((x) => x && (x.kind === 'box' || x.kind === 'cyl')) : [],
      bodies: Array.isArray(a.bodies) ? a.bodies.filter((b) => b?.mesh?.positions && b.mesh.indices) : [],
      ...(typeof a.clear === 'number' && a.clear > 0 ? { clear: Math.min(a.clear, 1e4) } : {}),
    };
  }
  return out;
}

/** is the set-up anything but the stage-1 default (then the extended path is used) */
export function setupIsDefault(s: TopoSetup): boolean {
  return s.space.kind === 'part' && s.keep.auto && s.keep.autoThickness == null && !s.keep.faces.length && !s.keep.surface && !s.keep.part
    && !s.avoid.shapes.length && !s.avoid.clear && !s.avoid.bodies.length && !s.symmetry.some(Boolean) && !s.overhang;
}

/** the mesh that bounds the design space (null: the part itself) */
export function designSpaceMesh(part: TriMesh, s: TopoSetup): TriMesh | null {
  if (s.space.kind === 'box') {
    if (s.space.min && s.space.max) return boxMesh(s.space.min, s.space.max);
    const bb = meshBBox(part), o = s.space.offset;
    return boxMesh([bb.min[0] - o, bb.min[1] - o, bb.min[2] - o], [bb.max[0] + o, bb.max[1] + o, bb.max[2] + o]);
  }
  if (s.space.kind === 'body') return s.space.mesh;
  return null;
}

// --- geometry helpers ---

export function rotMatrix(rot?: Vec3): number[] {
  const [a, b, c] = rot ?? [0, 0, 0];
  const ca = Math.cos(a), sa = Math.sin(a), cb = Math.cos(b), sb = Math.sin(b), cc = Math.cos(c), sc = Math.sin(c);
  // R = Rx(a)·Ry(b)·Rz(c) (three.js Euler order 'XYZ'), row-major
  return [
    cb * cc, -cb * sc, sb,
    ca * sc + sa * sb * cc, ca * cc - sa * sb * sc, -sa * cb,
    sa * sc - ca * sb * cc, sa * cc + ca * sb * sc, ca * cb,
  ];
}

/** is point p inside the shape (local coordinates: Rᵀ(p − centre)) */
export function insideShape(sh: AvoidShape, p: Vec3): boolean {
  const R = rotMatrix(sh.rot);
  const d = [p[0] - sh.center[0], p[1] - sh.center[1], p[2] - sh.center[2]];
  const l = [0, 1, 2].map((j) => R[j] * d[0] + R[3 + j] * d[1] + R[6 + j] * d[2]);
  if (sh.kind === 'box') return Math.abs(l[0]) <= sh.size[0] / 2 && Math.abs(l[1]) <= sh.size[1] / 2 && Math.abs(l[2]) <= sh.size[2] / 2;
  // cylinder: axis along local y (three.js CylinderGeometry)
  return Math.abs(l[1]) <= sh.height / 2 && l[0] * l[0] + l[2] * l[2] <= sh.radius * sh.radius;
}

/** squared distance from p to triangle abc (Ericson, Real-Time Collision Detection 5.1.5) */
function distTri2(p: Vec3, a: number[], b: number[], c: number[]): number {
  const sub = (u: number[], v: number[]) => [u[0] - v[0], u[1] - v[1], u[2] - v[2]];
  const dot = (u: number[], v: number[]) => u[0] * v[0] + u[1] * v[1] + u[2] * v[2];
  const ab = sub(b, a), ac = sub(c, a), ap = sub(p, a);
  const d1 = dot(ab, ap), d2 = dot(ac, ap);
  let q: number[];
  if (d1 <= 0 && d2 <= 0) q = a;
  else {
    const bp = sub(p, b), d3 = dot(ab, bp), d4 = dot(ac, bp);
    if (d3 >= 0 && d4 <= d3) q = b;
    else {
      const vc = d1 * d4 - d3 * d2;
      if (vc <= 0 && d1 >= 0 && d3 <= 0) { const v = d1 / (d1 - d3); q = [a[0] + v * ab[0], a[1] + v * ab[1], a[2] + v * ab[2]]; }
      else {
        const cp = sub(p, c), d5 = dot(ab, cp), d6 = dot(ac, cp);
        if (d6 >= 0 && d5 <= d6) q = c;
        else {
          const vb = d5 * d2 - d1 * d6;
          if (vb <= 0 && d2 >= 0 && d6 <= 0) { const w = d2 / (d2 - d6); q = [a[0] + w * ac[0], a[1] + w * ac[1], a[2] + w * ac[2]]; }
          else {
            const va = d3 * d6 - d5 * d4;
            if (va <= 0 && d4 - d3 >= 0 && d5 - d6 >= 0) {
              const w = (d4 - d3) / (d4 - d3 + (d5 - d6));
              q = [b[0] + w * (c[0] - b[0]), b[1] + w * (c[1] - b[1]), b[2] + w * (c[2] - b[2])];
            } else {
              const den = 1 / (va + vb + vc), v = vb * den, w = vc * den;
              q = [a[0] + ab[0] * v + ac[0] * w, a[1] + ab[1] * v + ac[1] * w, a[2] + ab[2] * v + ac[2] * w];
            }
          }
        }
      }
    }
  }
  const e = sub(p, q);
  return dot(e, e);
}

type Grid = Pick<VoxelGrid, 'nx' | 'ny' | 'nz' | 'h' | 'origin'>;

export interface TagInput {
  grid: Grid;
  /** grid cell of each element */
  elCell: Int32Array;
  /** 8 node ids per element and the grid node of each node */
  elNodes: Int32Array;
  /** nodes at supports and loads */
  keepNodes: Uint8Array;
  /** cells inside the original part (the part's own voxels; for the surface option) */
  partOcc: Uint8Array;
  part: TriMesh;
  /** triangles of the part under supports and loads (for the free space in front of them) */
  bcTris?: ArrayLike<number>;
  /** the same per support and load (a bore among them is kept free along its whole axis) */
  bcRegions?: number[][];
}

export interface TagResult {
  tags: Uint8Array;
  /** hints for the user */
  hints: ('avoidHitsBc' | 'keepAll' | 'noDesign')[];
}

/** element tags for the set-up (tag 3 wins over tag 2) */
export function computeTags(inp: TagInput, s: TopoSetup): TagResult {
  const { grid, elCell, elNodes, keepNodes, partOcc, part } = inp;
  const { nx, ny, h, origin } = grid;
  const n = elCell.length;
  const tags = new Uint8Array(n).fill(TAG_DESIGN);
  const cellEl = new Int32Array(grid.nx * grid.ny * grid.nz).fill(-1);
  for (let e = 0; e < n; e++) cellEl[elCell[e]] = e;
  const ijk = (c: number) => [c % nx, Math.floor(c / nx) % ny, Math.floor(c / (nx * ny))];
  const centre = (c: number): Vec3 => { const [i, j, k] = ijk(c); return [origin[0] + (i + 0.5) * h, origin[1] + (j + 0.5) * h, origin[2] + (k + 0.5) * h]; };
  // elements at supports and loads
  const bcEl = new Uint8Array(n);
  for (let e = 0; e < n; e++) for (let a = 0; a < 8; a++) if (keepNodes[elNodes[e * 8 + a]]) { bcEl[e] = 1; break; }

  if (s.keep.auto) {
    // one voxel (touching) plus further layers up to the thickness, measured between voxel centres
    const extra = s.keep.autoThickness == null ? 0 : Math.max(0, s.keep.autoThickness - h);
    const r = Math.ceil(extra / h);
    for (let e = 0; e < n; e++) {
      if (!bcEl[e]) continue;
      tags[e] = TAG_KEEP;
      if (r === 0) continue;
      const [i, j, k] = ijk(elCell[e]);
      for (let dk = -r; dk <= r; dk++) for (let dj = -r; dj <= r; dj++) for (let di = -r; di <= r; di++) {
        if ((di * di + dj * dj + dk * dk) * h * h > extra * extra + 1e-9) continue;
        const a = i + di, b = j + dj, c = k + dk;
        if (a < 0 || b < 0 || c < 0 || a >= nx || b >= ny || c >= grid.nz) continue;
        const q = cellEl[a + nx * (b + ny * c)];
        if (q >= 0) tags[q] = TAG_KEEP;
      }
    }
  }
  if (s.keep.surface) {
    for (let e = 0; e < n; e++) {
      const c = elCell[e];
      if (!partOcc[c]) continue;
      const [i, j, k] = ijk(c);
      const nb = [[i - 1, j, k], [i + 1, j, k], [i, j - 1, k], [i, j + 1, k], [i, j, k - 1], [i, j, k + 1]];
      if (nb.some(([a, b, cc]) => a < 0 || b < 0 || cc < 0 || a >= nx || b >= ny || cc >= grid.nz || !partOcc[a + nx * (b + ny * cc)])) tags[e] = TAG_KEEP;
    }
  }
  const P = part.positions, I = part.indices;
  for (const f of s.keep.faces) {
    // voxels whose centre is within the thickness (at least half a voxel) of a picked triangle
    const d = Math.max(f.thickness, 0.5 * h * Math.sqrt(3));
    for (const t of f.triangles) {
      const a = [P[I[t * 3] * 3], P[I[t * 3] * 3 + 1], P[I[t * 3] * 3 + 2]];
      const b = [P[I[t * 3 + 1] * 3], P[I[t * 3 + 1] * 3 + 1], P[I[t * 3 + 1] * 3 + 2]];
      const c = [P[I[t * 3 + 2] * 3], P[I[t * 3 + 2] * 3 + 1], P[I[t * 3 + 2] * 3 + 2]];
      const lo = [0, 1, 2].map((ax) => Math.max(0, Math.floor((Math.min(a[ax], b[ax], c[ax]) - d - origin[ax]) / h)));
      const hiC = [0, 1, 2].map((ax) => Math.min([grid.nx, grid.ny, grid.nz][ax] - 1, Math.floor((Math.max(a[ax], b[ax], c[ax]) + d - origin[ax]) / h)));
      for (let k = lo[2]; k <= hiC[2]; k++) for (let j = lo[1]; j <= hiC[1]; j++) for (let i = lo[0]; i <= hiC[0]; i++) {
        const q = cellEl[i + nx * (j + ny * k)];
        if (q < 0 || tags[q] === TAG_KEEP) continue;
        if (distTri2(centre(elCell[q]), a, b, c) <= d * d) tags[q] = TAG_KEEP;
      }
    }
  }
  if (s.keep.part) for (let e = 0; e < n; e++) if (partOcc[elCell[e]]) tags[e] = TAG_KEEP;
  // free space in front of the support and load faces: from points on each face, walk outward along its normal
  // up to the depth or until the walk enters the part again (a bore is cleared from all sides up to its axis)
  const cleared = new Uint8Array(n);
  if (s.avoid.clear && inp.bcTris?.length) {
    const depth = s.avoid.clear, step = h / 2;
    const P2 = part.positions, I2 = part.indices;
    const seen = new Set<number>();
    for (let q = 0; q < inp.bcTris.length; q++) {
      const t: number = inp.bcTris[q];
      if (seen.has(t)) continue;
      seen.add(t);
      const A: number[] = [0, 1, 2].map((d): number => P2[I2[t * 3] * 3 + d]), B: number[] = [0, 1, 2].map((d): number => P2[I2[t * 3 + 1] * 3 + d]), C: number[] = [0, 1, 2].map((d): number => P2[I2[t * 3 + 2] * 3 + d]);
      const u = [B[0] - A[0], B[1] - A[1], B[2] - A[2]], v = [C[0] - A[0], C[1] - A[1], C[2] - A[2]];
      const nn = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]];
      const len = Math.hypot(nn[0], nn[1], nn[2]);
      if (!(len > 0)) continue;
      for (let d = 0; d < 3; d++) nn[d] /= len;
      const edge = Math.max(Math.hypot(u[0], u[1], u[2]), Math.hypot(v[0], v[1], v[2]), Math.hypot(C[0] - B[0], C[1] - B[1], C[2] - B[2]));
      const m = Math.max(1, Math.ceil(edge / step));
      for (let a = 0; a <= m; a++) for (let b = 0; a + b <= m; b++) {
        const wa = a / m, wb = b / m;
        const p: number[] = [0, 1, 2].map((d): number => A[d] + wa * u[d] + wb * v[d]);
        let left = false;
        for (let s2 = step / 2; s2 <= depth; s2 += step) {
          const x: number[] = [0, 1, 2].map((d): number => Math.floor((p[d] + nn[d] * s2 - origin[d]) / h));
          if (x[0] < 0 || x[1] < 0 || x[2] < 0 || x[0] >= nx || x[1] >= ny || x[2] >= grid.nz) break;
          const c = x[0] + nx * (x[1] + ny * x[2]);
          if (partOcc[c]) { if (left) break; continue; }
          left = true;
          const e = cellEl[c];
          if (e >= 0) cleared[e] = 1;
        }
      }
    }
    // bores (a concave cylindrical support or load face): free along the whole axis, so the bolt can go through
    for (const reg of inp.bcRegions ?? []) {
      const fit = reg.length >= 6 ? cylinderFit(part, reg) : null;
      if (!fit) continue;
      const { axis: ax, center: c0, radius: R } = fit;
      // concave: the face normals point towards the axis
      let inward = 0;
      for (const t of reg) {
        const q = [0, 1, 2].map((d) => (P2[I2[t * 3] * 3 + d] + P2[I2[t * 3 + 1] * 3 + d] + P2[I2[t * 3 + 2] * 3 + d]) / 3);
        const A = [0, 1, 2].map((d) => P2[I2[t * 3] * 3 + d]), B = [0, 1, 2].map((d) => P2[I2[t * 3 + 1] * 3 + d]), C = [0, 1, 2].map((d) => P2[I2[t * 3 + 2] * 3 + d]);
        const u = [B[0] - A[0], B[1] - A[1], B[2] - A[2]], v = [C[0] - A[0], C[1] - A[1], C[2] - A[2]];
        const nn = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]];
        const r = [q[0] - c0[0], q[1] - c0[1], q[2] - c0[2]];
        const along = r[0] * ax[0] + r[1] * ax[1] + r[2] * ax[2];
        inward += -(nn[0] * (r[0] - along * ax[0]) + nn[1] * (r[1] - along * ax[1]) + nn[2] * (r[2] - along * ax[2]));
      }
      if (!(inward > 0)) continue;
      for (let e = 0; e < n; e++) {
        const c = elCell[e];
        if (partOcc[c]) continue;
        const p = centre(c);
        const r = [p[0] - c0[0], p[1] - c0[1], p[2] - c0[2]];
        const along = r[0] * ax[0] + r[1] * ax[1] + r[2] * ax[2];
        const d2 = (r[0] - along * ax[0]) ** 2 + (r[1] - along * ax[1]) ** 2 + (r[2] - along * ax[2]) ** 2;
        if (d2 <= R * R) cleared[e] = 1;
      }
    }
    for (let e = 0; e < n; e++) if (cleared[e]) tags[e] = TAG_VOID;
  }
  // keep free
  for (const sh of s.avoid.shapes) for (let e = 0; e < n; e++) if (insideShape(sh, centre(elCell[e]))) tags[e] = TAG_VOID;
  for (const b of s.avoid.bodies) {
    const fr = cellFractions(b.mesh, grid);
    for (let e = 0; e < n; e++) if (fr[elCell[e]] >= 0.5) tags[e] = TAG_VOID;
  }
  const hints: TagResult['hints'] = [];
  let hit = false, design = 0;
  for (let e = 0; e < n; e++) {
    if (bcEl[e] && tags[e] === TAG_VOID && !cleared[e]) hit = true;
    if (tags[e] === TAG_DESIGN) design++;
  }
  if (hit) hints.push('avoidHitsBc');
  if (design === 0) hints.push('noDesign');
  return { tags, hints };
}

/**
 * Mirror groups for the chosen planes (through the centre of the bounding box of the design elements, i.e. of
 * the elements that are not keep-free … all elements). Each group lists the elements that are images of each
 * other (2, 4 or 8); elements whose images are missing or have another tag are not grouped (`unpaired`).
 */
export function mirrorGroups(grid: Grid, elCell: Int32Array, tags: Uint8Array, planes: [boolean, boolean, boolean]):
  { groups: Int32Array[]; unpaired: number } {
  const { nx, ny, nz } = grid;
  const n = elCell.length;
  if (!planes.some(Boolean)) return { groups: [], unpaired: 0 };
  const cellEl = new Int32Array(nx * ny * nz).fill(-1);
  const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
  for (let e = 0; e < n; e++) {
    const c = elCell[e];
    cellEl[c] = e;
    const ijk = [c % nx, Math.floor(c / nx) % ny, Math.floor(c / (nx * ny))];
    for (let d = 0; d < 3; d++) { lo[d] = Math.min(lo[d], ijk[d]); hi[d] = Math.max(hi[d], ijk[d]); }
  }
  const axes = [0, 1, 2].filter((d) => planes[d]);
  const seen = new Uint8Array(n);
  const groups: Int32Array[] = [];
  let unpaired = 0;
  for (let e = 0; e < n; e++) {
    if (seen[e] || tags[e] !== TAG_DESIGN) continue;
    const c = elCell[e];
    const ijk = [c % nx, Math.floor(c / nx) % ny, Math.floor(c / (nx * ny))];
    const members = new Set<number>();
    let ok = true;
    for (let mask = 0; mask < 1 << axes.length; mask++) {
      const p = ijk.slice();
      axes.forEach((d, b) => { if (mask & (1 << b)) p[d] = lo[d] + hi[d] - p[d]; });
      const q = cellEl[p[0] + nx * (p[1] + ny * p[2])];
      if (q < 0 || tags[q] !== TAG_DESIGN) { ok = false; break; }
      members.add(q);
    }
    if (!ok) { seen[e] = 1; unpaired++; continue; }
    const g = Int32Array.from([...members].sort((a, b) => a - b));
    for (const q of g) seen[q] = 1;
    if (g.length > 1) groups.push(g);
  }
  return { groups, unpaired };
}

/** average a field over the mirror groups (summed in a fixed order: the result is bit-identical in a group) */
export function symmetrize(groups: Int32Array[], v: Float64Array): void {
  for (const g of groups) {
    let s = 0;
    for (let i = 0; i < g.length; i++) s += v[g[i]];
    s /= g.length;
    for (let i = 0; i < g.length; i++) v[g[i]] = s;
  }
}

/** are the support and load nodes symmetric for the planes (otherwise the user gets a hint) */
export function bcSymmetric(grid: Grid, nodeGrid: Int32Array, keepNodes: Uint8Array, elCell: Int32Array, planes: [boolean, boolean, boolean]): boolean {
  const gx = grid.nx + 1, gy = grid.ny + 1;
  const { nx, ny } = grid;
  const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
  for (let e = 0; e < elCell.length; e++) {
    const c = elCell[e];
    const ijk = [c % nx, Math.floor(c / nx) % ny, Math.floor(c / (nx * ny))];
    for (let d = 0; d < 3; d++) { lo[d] = Math.min(lo[d], ijk[d]); hi[d] = Math.max(hi[d] + 0, ijk[d]); }
  }
  const set = new Set<number>();
  for (let n = 0; n < keepNodes.length; n++) if (keepNodes[n]) set.add(nodeGrid[n]);
  for (const g of set) {
    const p = [g % gx, Math.floor(g / gx) % gy, Math.floor(g / (gx * gy))];
    for (let d = 0; d < 3; d++) {
      if (!planes[d]) continue;
      const q = p.slice();
      // nodes run from lo to hi + 1
      q[d] = lo[d] + hi[d] + 1 - p[d];
      if (!set.has(q[0] + gx * (q[1] + gy * q[2]))) return false;
    }
  }
  return true;
}
