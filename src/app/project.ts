/**
 * Project file (.breakpoint; older files: .printcheck): model, surroundings, supports, loads, material, settings and
 * (optionally) the result.
 *
 * Layout before compression: "PCHK" | u32 header length | header JSON (UTF-8) | padding to 8 |
 * binary blobs (8-byte aligned). Typed arrays in the object tree are replaced by {"$ta": index}
 * referring to an entry in header.blobs. The whole file is gzip-compressed.
 */
import type { Limits } from '../core/evaluate';
import type { Material } from '../core/materials';
import type { LoadKind } from '../core/loads';
import type { Vec3 } from '../core/mesh';
import type { BedKey, SupportType } from '../core/supports';
import type { PublicResult } from '../worker/analysis.worker';
import { migrateTopoSetup, type TopoSetup } from '../core/topo/setup';
import type { TopologyResult } from '../core/analysis';
import { migrateConnectors, type Connector } from '../core/gen/connectors';
import { migrateVariantParams, type GenParams, type VariantParams } from '../core/gen/variants';

/**
 * 2: generative design set-up (`designSetup`); files of version 1 open with the default set-up (mode A).
 * 3: variant study (`study`); older files open without one.
 * 4: three programs: `topoSetup` (was `designSetup`) and `gen: { params, variants }` (was `study`); the proposals
 *    carry their shape variation (seed, weights, symmetry, space, similarity, start, resolution step, overhang).
 *    Files of version ≤ 3 are migrated on opening.
 *    Later additions to version 4 (optional, ignored by older readers): `gen.connectors` (design from nothing),
 *    box bounds of the design space, `keep.part`, `avoid.clear`.
 */
export const PROJECT_VERSION = 4;
export const PROJECT_EXT = '.breakpoint';
const FORMATS = ['breakpoint', 'printcheck'];

export function isProjectFile(name: string): boolean {
  const n = name.toLowerCase();
  return n.endsWith(PROJECT_EXT) || n.endsWith('.printcheck');
}

export interface ProjectData {
  name: string;
  mesh: { positions: Float64Array; indices: Uint32Array };
  bodies: number;
  /** surrounding bodies (not analysed), shown translucent */
  env?: { name: string; mesh: { positions: Float64Array; indices: Uint32Array } }[];
  /** bodies with their own material (review D2.4); their geometry is also part of `mesh` */
  parts?: { name: string; mesh: { positions: Float64Array; indices: Uint32Array }; material: Material }[];
  material: Material;
  limits: Limits;
  mode: 'fast' | 'accurate';
  selfWeight: boolean;
  supports: { type: SupportType; triangles: number[]; axes?: [boolean, boolean, boolean]; bed?: BedKey }[];
  loads: {
    triangles: number[]; kg: number; dir: string;
    kind?: LoadKind; vec?: Vec3; point?: Vec3; torqueNm?: number; case?: number; seed?: number;
    shape?: 'face' | 'point' | 'circle'; center?: Vec3; radius?: number; via?: 'direct' | BedKey;
  }[];
  /** further settings (absent in files of version 1.1; printDir / mode 'custom' from version 1.2) */
  settings?: {
    mode?: string; advanced?: boolean; voxelTarget?: number; printDir?: 0 | 1 | 2 | null;
    printed?: boolean; printVec?: Vec3; fill?: { wall: number; infill: number }; caseNames?: string[];
    /** walls & infill (experimental) switched on; absent in older files, see legacyFillEnabled */
    fillEnabled?: boolean;
    /** non-linear analysis options (absent in older files: off) */
    nl?: { plastic: boolean; geometric: boolean; caseIndex: number };
    /** linear buckling analysis (absent in older files: on) */
    buckling?: boolean;
  };
  /** design set-up of the topology optimisation and the generative design (absent before version 2: default, mode A
   * with the automatic keep zone) */
  topoSetup?: TopoSetup;
  /** generative design: its parameters and proposals (version 3: `study`, only the proposals) */
  gen?: { params?: GenParams; variants: ProjectVariant[]; /** design from nothing: its connectors (the model is their union) */ connectors?: Connector[];
    /** the proposals are a volume series (cards with params.sweep): compression ratios of the stored peak stresses,
     *  density of the series' material (g/cm³) and its number of steps */
    sweep?: SweepMeta };
  result: PublicResult | null;
}

export interface SweepMeta {
  ratios: number[];
  density: number;
  total: number;
}

/** a study variant as saved: the card and the densities to rebuild its shape from (8-bit, the surface is not stored) */
export interface StoredVariant {
  res: Omit<TopologyResult, 'surface' | 'rho' | 'passive'> & { rhoQ: Uint8Array };
  volume: number;
  sfTarget: number;
}
export interface ProjectVariant {
  params: VariantParams;
  materialName: string;
  state: 'queued' | 'done' | 'failed';
  thumb?: string;
  massG?: number;
  stiff?: number;
  sf?: number | null;
  /** the shape is not one piece that joins supports and loads (no safety factor) */
  broken?: boolean;
  iterations?: number;
  seconds?: number;
  hints?: string[];
  /** volume series: peak stress per compression ratio of the series (MPa) */
  peak?: number[];
  stored?: StoredVariant;
}

const num = (x: unknown): x is number => typeof x === 'number' && Number.isFinite(x);

/** generative-design parameters read from a file; unusable ones are dropped (the UI then uses its defaults) */
export function migrateGenParams(raw: unknown): GenParams | undefined {
  const p = raw as Record<string, unknown> | undefined;
  if (!p || (p.mode !== 'stiff' && p.mode !== 'light') || !Array.isArray(p.values) || !p.values.every(num)
    || !Array.isArray(p.rMins) || !p.rMins.every((r) => r === null || num(r)) || !Array.isArray(p.materials)) return undefined;
  const d = p.diversity as Record<string, unknown> | undefined;
  const v = d?.vary as Record<string, unknown> | undefined;
  return {
    mode: p.mode, values: p.values as number[], rMins: p.rMins as (number | null)[], materials: (p.materials as unknown[]).map(String),
    ...(d && num(d.count) && num(d.seed) && v ? {
      diversity: { count: Math.max(1, Math.min(8, Math.round(d.count))), seed: d.seed,
        vary: { seed: !!v.seed, weights: !!v.weights, symmetry: !!v.symmetry, space: !!v.space, similar: !!v.similar } },
    } : {}),
    ...(p.coarseFine === true ? { coarseFine: true } : {}),
    ...(num(p.massG) && p.massG > 0 ? { massG: p.massG } : {}),
  };
}

/** the generative design read from a file (version ≤ 3: the study's proposals only) */
export function migrateGen(raw: unknown): ProjectData['gen'] {
  const g = raw as Record<string, unknown> | undefined;
  const variants = migrateStudy(g?.variants);
  const params = migrateGenParams(g?.params);
  const connectors = migrateConnectors(g?.connectors);
  const sw = g?.sweep as Record<string, unknown> | undefined;
  const sweep = sw && Array.isArray(sw.ratios) && sw.ratios.length && sw.ratios.every(num) && num(sw.density) && sw.density > 0 && num(sw.total)
    ? { ratios: sw.ratios as number[], density: sw.density, total: Math.max(1, Math.round(sw.total)) } : undefined;
  return variants || params || connectors.length
    ? { ...(params ? { params } : {}), variants: variants ?? [], ...(connectors.length ? { connectors } : {}), ...(sweep && variants ? { sweep } : {}) } : undefined;
}

/** checks a study read from a file; unusable variants are left out, unusable densities dropped */
export function migrateStudy(raw: unknown): ProjectVariant[] | undefined {
  if (!Array.isArray(raw)) return undefined;
  const out: ProjectVariant[] = [];
  for (const v of raw as Record<string, unknown>[]) {
    const p = v?.params as Record<string, unknown> | undefined;
    if (!p || (p.mode !== 'stiff' && p.mode !== 'light') || !num(p.value) || !(p.rMin === null || num(p.rMin)) || typeof p.material !== 'string') continue;
    const state = v.state === 'done' || v.state === 'failed' ? v.state : 'queued';
    const st = v.stored as Record<string, unknown> | undefined;
    const r = st?.res as Record<string, unknown> | undefined;
    const g = r?.grid as Record<string, unknown> | undefined;
    const okStored = !!r && r.elCell instanceof Int32Array && r.tags instanceof Uint8Array && r.rhoQ instanceof Uint8Array
      && r.tags.length === r.elCell.length && r.rhoQ.length === r.elCell.length && !!g && num(g.nx) && num(g.ny) && num(g.nz) && num(g.h)
      && Array.isArray(g.origin) && num(r.voxelSize) && num(st?.volume) && num(st?.sfTarget);
    out.push({
      params: { mode: p.mode, value: p.value, rMin: p.rMin as number | null, material: p.material, ...migrateVariantParams(p) },
      materialName: String(v.materialName ?? ''),
      state: state === 'done' && !okStored ? 'failed' : state,
      thumb: typeof v.thumb === 'string' && v.thumb.startsWith('data:image/png') ? v.thumb : undefined,
      massG: num(v.massG) ? v.massG : undefined,
      stiff: num(v.stiff) ? v.stiff : undefined,
      sf: num(v.sf) ? v.sf : null,
      ...(v.broken === true ? { broken: true } : {}),
      iterations: num(v.iterations) ? v.iterations : undefined,
      seconds: num(v.seconds) ? v.seconds : undefined,
      ...(Array.isArray(v.hints) ? { hints: v.hints.map(String) } : {}),
      ...(Array.isArray(v.peak) && v.peak.length && v.peak.every(num) ? { peak: v.peak as number[] } : {}),
      ...(okStored ? { stored: st as unknown as StoredVariant } : {}),
    });
  }
  return out.length ? out : undefined;
}

type TA = Float64Array | Float32Array | Int32Array | Uint32Array | Uint8Array | Uint16Array | Int16Array;
const CTORS = { Float64Array, Float32Array, Int32Array, Uint32Array, Uint8Array, Uint16Array, Int16Array } as const;
type CtorName = keyof typeof CTORS;
interface Blob { type: CtorName; offset: number; length: number }

export class ProjectError extends Error {
  constructor(public code: 'format' | 'version') {
    super(code);
  }
}

const align8 = (n: number) => (n + 7) & ~7;

/** Serialize an object tree containing typed arrays into one binary buffer (uncompressed). */
export function packBinary(root: unknown): Uint8Array {
  const arrays: TA[] = [];
  const blobs: Blob[] = [];
  let offset = 0;
  const json = JSON.stringify(root, function (this: unknown, _k, v) {
    if (ArrayBuffer.isView(v) && !(v instanceof DataView)) {
      const a = v as TA;
      const type = a.constructor.name as CtorName;
      if (!(type in CTORS)) throw new Error(`unsupported array ${type}`);
      blobs.push({ type, offset, length: a.length });
      arrays.push(a);
      offset = align8(offset + a.byteLength);
      return { $ta: blobs.length - 1 };
    }
    if (typeof v === 'number' && !Number.isFinite(v)) return { $num: String(v) };
    return v;
  });
  const header = new TextEncoder().encode(JSON.stringify({ blobs, root: '__ROOT__' }).replace('"__ROOT__"', json));
  const start = align8(8 + header.length);
  const out = new Uint8Array(start + offset);
  out.set([0x50, 0x43, 0x48, 0x4b]); // "PCHK"
  new DataView(out.buffer).setUint32(4, header.length, true);
  out.set(header, 8);
  for (let i = 0; i < arrays.length; i++) {
    const a = arrays[i];
    out.set(new Uint8Array(a.buffer, a.byteOffset, a.byteLength), start + blobs[i].offset);
  }
  return out;
}

export function unpackBinary(bytes: Uint8Array): unknown {
  if (bytes.length < 8 || String.fromCharCode(...bytes.subarray(0, 4)) !== 'PCHK') throw new ProjectError('format');
  const hl = new DataView(bytes.buffer, bytes.byteOffset).getUint32(4, true);
  if (8 + hl > bytes.length) throw new ProjectError('format');
  let head: { blobs: Blob[]; root: unknown };
  try {
    head = JSON.parse(new TextDecoder().decode(bytes.subarray(8, 8 + hl)));
  } catch {
    throw new ProjectError('format');
  }
  const start = align8(8 + hl);
  const revive = (v: unknown): unknown => {
    if (Array.isArray(v)) return v.map(revive);
    if (v && typeof v === 'object') {
      const o = v as Record<string, unknown>;
      if (typeof o.$ta === 'number') {
        const b = head.blobs[o.$ta];
        const C = CTORS[b.type];
        if (!C) throw new ProjectError('format');
        const n = b.length * C.BYTES_PER_ELEMENT;
        if (start + b.offset + n > bytes.length) throw new ProjectError('format');
        // copy into a fresh, aligned buffer
        const copy = new Uint8Array(n);
        copy.set(bytes.subarray(start + b.offset, start + b.offset + n));
        return new C(copy.buffer);
      }
      if (typeof o.$num === 'string') return Number(o.$num);
      const out: Record<string, unknown> = {};
      for (const k of Object.keys(o)) out[k] = revive(o[k]);
      return out;
    }
    return v;
  };
  return revive(head.root);
}

async function pipe(bytes: Uint8Array, stream: CompressionStream | DecompressionStream): Promise<Uint8Array> {
  const s = new Blob([bytes as BlobPart]).stream().pipeThrough(stream);
  return new Uint8Array(await new Response(s).arrayBuffer());
}

export async function encodeProject(p: ProjectData): Promise<Uint8Array> {
  const doc = {
    format: 'breakpoint',
    version: PROJECT_VERSION,
    ...p,
    supports: p.supports.map((s) => ({ ...s, triangles: Int32Array.from(s.triangles) })),
    loads: p.loads.map((l) => ({ ...l, triangles: Int32Array.from(l.triangles) })),
    ...(p.topoSetup ? {
      topoSetup: { ...p.topoSetup, keep: { ...p.topoSetup.keep, faces: p.topoSetup.keep.faces.map((f) => ({ ...f, triangles: Int32Array.from(f.triangles) })) } },
    } : {}),
  };
  return pipe(packBinary(doc), new CompressionStream('gzip'));
}

export async function decodeProject(bytes: Uint8Array): Promise<ProjectData> {
  let raw: Uint8Array;
  try {
    raw = await pipe(bytes, new DecompressionStream('gzip'));
  } catch {
    throw new ProjectError('format');
  }
  const doc = unpackBinary(raw) as Record<string, unknown> & ProjectData & { format: string; version: number };
  if (!FORMATS.includes(doc.format)) throw new ProjectError('format');
  if (typeof doc.version !== 'number' || doc.version > PROJECT_VERSION) throw new ProjectError('version');
  if (!(doc.mesh?.positions instanceof Float64Array) || !(doc.mesh?.indices instanceof Uint32Array)) throw new ProjectError('format');
  return {
    name: String(doc.name ?? 'model'),
    mesh: doc.mesh,
    bodies: doc.bodies ?? 1,
    env: Array.isArray(doc.env)
      ? doc.env.filter((e) => e?.mesh?.positions instanceof Float64Array && e.mesh.indices instanceof Uint32Array)
        .map((e) => ({ name: String(e.name ?? ''), mesh: e.mesh }))
      : [],
    parts: Array.isArray(doc.parts)
      ? doc.parts.filter((e) => e?.mesh?.positions instanceof Float64Array && e.mesh.indices instanceof Uint32Array && e.material)
        .map((e) => ({ name: String(e.name ?? ''), mesh: e.mesh, material: e.material }))
      : [],
    material: doc.material,
    limits: doc.limits,
    mode: doc.mode === 'accurate' ? 'accurate' : 'fast',
    selfWeight: !!doc.selfWeight,
    supports: (doc.supports ?? []).map((s) => ({
      type: s.type, triangles: Array.from(s.triangles),
      ...(Array.isArray(s.axes) && s.axes.length === 3 ? { axes: s.axes.map(Boolean) as [boolean, boolean, boolean] } : {}),
      ...(typeof s.bed === 'string' ? { bed: s.bed } : {}),
    })),
    loads: (doc.loads ?? []).map((l) => ({ ...l, triangles: Array.from(l.triangles) })),
    settings: doc.settings,
    topoSetup: migrateTopoSetup(doc.version >= 4 ? doc.topoSetup : (doc as Record<string, unknown>).designSetup),
    gen: migrateGen(doc.version >= 4 ? doc.gen : { variants: (doc as Record<string, unknown>).study }),
    result: doc.result ?? null,
  };
}

/** Trigger a download in the browser. */
export function download(bytes: Uint8Array, filename: string): void {
  const url = URL.createObjectURL(new Blob([bytes as BlobPart], { type: 'application/octet-stream' }));
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
