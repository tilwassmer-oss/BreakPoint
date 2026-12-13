/**
 * Connectors of a generative design started from nothing: the places where the new part meets its surroundings
 * (bolt eyes, mounting pads, imported pieces). They are the only geometry the user gives; supports and loads are
 * placed on their faces, they stay solid (keep), and the design space around them is where the new shape grows.
 * Each connector becomes a closed, outward-oriented triangle mesh; the model is the union of these meshes.
 */
import { boxMesh, mergeMeshes, meshBBox, type BBox, type TriMesh, type Vec3 } from '../mesh';
import { rotMatrix } from '../topo/setup';

export type Connector =
  /** bolt eye: a tube along its local y axis (outer radius, bore radius, length); bore 0 = solid boss */
  | { kind: 'eye'; center: Vec3; rot: Vec3; radius: number; bore: number; length: number }
  /** mounting pad: a block (size along local x, y, z) */
  | { kind: 'pad'; center: Vec3; rot: Vec3; size: Vec3 }
  /** an imported piece, moved by `offset` (mm) */
  | { kind: 'mesh'; name: string; mesh: TriMesh; offset: Vec3 };

/** segments around a circle (the chord error at r = 10 mm is ~0.02 mm) */
const SEG = 48;

function transform(m: TriMesh, center: Vec3, rot: Vec3): TriMesh {
  const R = rotMatrix(rot);
  const p = m.positions, out = new Float64Array(p.length);
  for (let i = 0; i < p.length; i += 3) {
    const x = p[i], y = p[i + 1], z = p[i + 2];
    for (let r = 0; r < 3; r++) out[i + r] = R[r * 3] * x + R[r * 3 + 1] * y + R[r * 3 + 2] * z + center[r];
  }
  return { positions: out, indices: m.indices };
}

/** tube (bore > 0) or cylinder along y, centred at the origin, outward-oriented */
export function tubeMesh(radius: number, bore: number, length: number, seg = SEG): TriMesh {
  const pos: number[] = [], idx: number[] = [];
  const y0 = -length / 2, y1 = length / 2;
  const ring = (r: number, y: number) => {
    const base = pos.length / 3;
    for (let i = 0; i < seg; i++) { const a = (2 * Math.PI * i) / seg; pos.push(r * Math.cos(a), y, -r * Math.sin(a)); }
    return base;
  };
  // the angle runs counter-clockwise seen from +y (x → −z), so (i, i+1) with +y up gives outward side faces
  const quad = (a: number, b: number, c: number, d: number) => { idx.push(a, b, c, a, c, d); };
  const o0 = ring(radius, y0), o1 = ring(radius, y1);
  for (let i = 0; i < seg; i++) { const j = (i + 1) % seg; quad(o0 + i, o0 + j, o1 + j, o1 + i); }
  if (bore > 0) {
    const i0 = ring(bore, y0), i1 = ring(bore, y1);
    for (let i = 0; i < seg; i++) {
      const j = (i + 1) % seg;
      quad(i0 + j, i0 + i, i1 + i, i1 + j); // bore wall faces the axis
      quad(o1 + i, o1 + j, i1 + j, i1 + i); // top annulus (+y)
      quad(o0 + j, o0 + i, i0 + i, i0 + j); // bottom annulus (−y)
    }
  } else {
    const c0 = pos.length / 3; pos.push(0, y0, 0);
    const c1 = pos.length / 3; pos.push(0, y1, 0);
    for (let i = 0; i < seg; i++) {
      const j = (i + 1) % seg;
      idx.push(c1, o1 + i, o1 + j);
      idx.push(c0, o0 + j, o0 + i);
    }
  }
  return { positions: new Float64Array(pos), indices: new Uint32Array(idx) };
}

/** closed mesh of one connector in model coordinates */
export function connectorMesh(c: Connector): TriMesh {
  if (c.kind === 'eye') return transform(tubeMesh(c.radius, Math.min(c.bore, c.radius * 0.95), c.length), c.center, c.rot);
  if (c.kind === 'pad') {
    const [a, b, d] = c.size.map((s) => s / 2);
    return transform(boxMesh([-a, -b, -d], [a, b, d]), c.center, c.rot);
  }
  const p = c.mesh.positions, out = new Float64Array(p.length);
  for (let i = 0; i < p.length; i++) out[i] = p[i] + c.offset[i % 3];
  return { positions: out, indices: c.mesh.indices };
}

/** the model of a design from nothing: all connectors in one mesh */
export function connectorsModel(list: Connector[]): TriMesh | null {
  return list.length ? mergeMeshes(list.map(connectorMesh)) : null;
}

/** pairs of connectors whose bounding boxes overlap (their meshes must not intersect: the voxeliser counts crossings) */
export function overlappingConnectors(list: Connector[]): [number, number][] {
  const bb = list.map((c) => meshBBox(connectorMesh(c)));
  const out: [number, number][] = [];
  for (let i = 0; i < bb.length; i++) for (let j = i + 1; j < bb.length; j++) if (boxesOverlap(bb[i], bb[j])) out.push([i, j]);
  return out;
}

function boxesOverlap(a: BBox, b: BBox): boolean {
  return [0, 1, 2].every((d) => a.min[d] < b.max[d] - 1e-9 && b.min[d] < a.max[d] - 1e-9);
}

/** analytic volume (mm³) of a primitive connector (tests, info) */
export function connectorVolume(c: Connector): number | null {
  if (c.kind === 'eye') return Math.PI * (c.radius ** 2 - Math.min(c.bore, c.radius * 0.95) ** 2) * c.length;
  if (c.kind === 'pad') return c.size[0] * c.size[1] * c.size[2];
  return null;
}

/** read connectors from a project file (broken entries are dropped) */
export function migrateConnectors(raw: unknown): Connector[] {
  if (!Array.isArray(raw)) return [];
  const v3 = (x: unknown, def: number): Vec3 | null => (Array.isArray(x) && x.length === 3 && x.every((n) => typeof n === 'number' && Number.isFinite(n)) ? [x[0], x[1], x[2]] : def === 0 ? [0, 0, 0] : null);
  const pos = (x: unknown) => (typeof x === 'number' && Number.isFinite(x) && x > 0 ? x : null);
  const out: Connector[] = [];
  for (const r of raw as Record<string, unknown>[]) {
    if (!r || typeof r !== 'object') continue;
    const center = v3(r.center, 0)!, rot = v3(r.rot, 0)!;
    if (r.kind === 'eye') {
      const radius = pos(r.radius), length = pos(r.length);
      const bore = typeof r.bore === 'number' && r.bore >= 0 ? r.bore : 0;
      if (radius && length) out.push({ kind: 'eye', center, rot, radius, bore: Math.min(bore, radius * 0.95), length });
    } else if (r.kind === 'pad') {
      const size = v3(r.size, 1);
      if (size && size.every((s) => s > 0)) out.push({ kind: 'pad', center, rot, size });
    } else if (r.kind === 'mesh') {
      const m = r.mesh as TriMesh | undefined;
      if (m?.positions && m.indices) out.push({ kind: 'mesh', name: String(r.name ?? ''), mesh: m, offset: v3(r.offset, 0)! });
    }
  }
  return out;
}
