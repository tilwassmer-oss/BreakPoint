/**
 * Variant study of the generative design: the proposals of a parameter study (value × rMin × material, phase 5 of
 * v2) and their shape variation (phase 2 of the three programs: start field, load-case weights, symmetry, design
 * space, similarity penalty – sampled by a seeded Latin hypercube), the Pareto front of mass against safety factor,
 * and the compact density format of a stored proposal.
 */
import { mulberry32 } from '../topo/start';

/** most proposals of one study (coarse; phase 3 reruns at most GEN_FINE_MAX of them fine) */
export const GEN_MAX = 24;
export const GEN_FINE_MAX = 6;
/** weight of the similarity penalty (calibrated on the bracket, docs/generative-design.md) */
export const GEN_SIMILAR = 1;
/** amplitude and length (× rMin) of the noise start field */
export const GEN_NOISE = { amplitude: 0.3, length: 1 };
/** parameter lists offered (spec v2 §5) */
export const GEN_VOLUMES = [0.15, 0.25, 0.35, 0.5];
export const GEN_SFS = [1.5, 2, 3];

export interface GenParams {
  mode: 'stiff' | 'light';
  /** mode A: shares of material; mode B: safety factors */
  values: number[];
  /** mode A: mass budget in g for every proposal (values are then ignored) */
  massG?: number;
  /** smallest member thicknesses, mm (null = automatic) */
  rMins: (number | null)[];
  /** material ids */
  materials: string[];
  /** shape variation (phase 2): proposals per combination and what varies between them (Latin hypercube, seeded) */
  diversity?: GenDiversity;
  /** phase 3: all proposals on a coarse grid first, then the best (one per shape group) again fine */
  coarseFine?: boolean;
}

export interface GenDiversity {
  /** proposals per combination of value × rMin × material (1 = no variation) */
  count: number;
  /** seed of the sampling (the same seed gives the same proposals) */
  seed: number;
  vary: { seed: boolean; weights: boolean; symmetry: boolean; space: boolean; similar: boolean };
}

export interface VariantParams {
  mode: 'stiff' | 'light';
  /** mode A: share of material, mode B: safety factor */
  value: number;
  /** mode A with a mass budget (g): the share follows from the design space's mass (value is then only a fallback) */
  massG?: number;
  rMin: number | null;
  material: string;
  /** shape variation (phase 2): seed of the noise start field (absent: uniform start) */
  seed?: number;
  /** weight per load case (absent: those of the set-up) */
  weights?: number[];
  /** mirror planes (absent: those of the set-up) */
  symmetry?: [boolean, boolean, boolean];
  /** design space (absent: that of the set-up) */
  space?: 'part' | 'box';
  /** weight of the similarity penalty against the proposals found before this one (absent: none) */
  similar?: number;
  /** "Von hier weiter": index of the proposal whose densities are the start field */
  from?: number;
  /** resolution step (phase 3): coarse proposals first (coarse grid), chosen ones again fine from the coarse shape */
  coarse?: boolean;
  fine?: boolean;
  /** overhang filter (phase 4): build direction (0 x, 1 y, 2 z, sign by `overhangUp`) */
  overhang?: { axis: 0 | 1 | 2; up: 1 | -1 };
  /** volume series: index of the step (`value` is then the share of the design region, SweepOptions.relative) */
  sweep?: number;
}

/** the optional fields of VariantParams read from a file (wrong types are dropped) */
export function migrateVariantParams(p: Record<string, unknown>): Partial<VariantParams> {
  const out: Partial<VariantParams> = {};
  const num = (x: unknown): x is number => typeof x === 'number' && Number.isFinite(x);
  if (num(p.massG) && p.massG > 0) out.massG = p.massG;
  if (num(p.seed)) out.seed = p.seed;
  if (Array.isArray(p.weights) && p.weights.every(num)) out.weights = p.weights as number[];
  if (Array.isArray(p.symmetry) && p.symmetry.length === 3) out.symmetry = p.symmetry.map(Boolean) as [boolean, boolean, boolean];
  if (p.space === 'part' || p.space === 'box') out.space = p.space;
  if (num(p.similar)) out.similar = p.similar;
  if (num(p.from) && p.from >= 0) out.from = Math.floor(p.from);
  if (p.fine === true) out.fine = true;
  if (p.coarse === true) out.coarse = true;
  if (num(p.sweep) && p.sweep >= 0) out.sweep = Math.floor(p.sweep);
  const o = p.overhang as Record<string, unknown> | undefined;
  if (o && (o.axis === 0 || o.axis === 1 || o.axis === 2) && (o.up === 1 || o.up === -1)) out.overhang = { axis: o.axis, up: o.up };
  return out;
}

/**
 * Latin hypercube in [0, 1)^dims with k samples: every dimension is cut into k strata and each stratum is used once;
 * seeded, so the same seed gives the same samples.
 */
export function latinHypercube(k: number, dims: number, seed: number): number[][] {
  const rnd = mulberry32(seed);
  const cols = Array.from({ length: dims }, () => {
    const perm = Array.from({ length: k }, (_, i) => i);
    for (let i = k - 1; i > 0; i--) { const j = Math.floor(rnd() * (i + 1)); [perm[i], perm[j]] = [perm[j], perm[i]]; }
    return perm.map((s) => (s + rnd()) / k);
  });
  return Array.from({ length: k }, (_, i) => cols.map((c) => c[i]));
}

/** what the sampler may vary for this model */
export interface GenContext {
  /** number of load cases (weights vary only with more than one) */
  cases: number;
  /** mirror planes of the set-up */
  symmetry: [boolean, boolean, boolean];
  /** design space of the set-up */
  space: 'part' | 'box' | 'body';
}

const SYM_OPTIONS: [boolean, boolean, boolean][] = [[false, false, false], [true, false, false], [false, true, false], [false, false, true]];

/**
 * All combinations value × rMin × material, each with `diversity.count` proposals: the first is the plain run
 * (uniform start, the set-up's weights, symmetry and space), the others are Latin-hypercube samples of what may vary.
 * At most GEN_MAX in all (the first ones in the order material → rMin → value → sample).
 */
export function genVariants(p: GenParams, ctx?: GenContext): VariantParams[] {
  const out: VariantParams[] = [];
  // a mass budget is one goal value
  const values = p.mode === 'stiff' && p.massG !== undefined ? [p.values[0] ?? 0.3] : [...new Set(p.values)].sort((a, b) => a - b);
  const rMins = [...new Set(p.rMins)];
  const mats = [...new Set(p.materials)];
  const d = p.diversity;
  const k = Math.max(1, Math.round(d?.count ?? 1));
  let combo = 0;
  for (const material of mats) for (const rMin of rMins) for (const value of values) {
    const mass = p.mode === 'stiff' && p.massG !== undefined ? { massG: p.massG } : {};
    const base: VariantParams = { mode: p.mode, value, rMin, material, ...mass, ...(p.coarseFine ? { coarse: true } : {}) };
    if (out.length < GEN_MAX) out.push(base);
    if (k > 1 && d) {
      // dims: seed, symmetry, space, then one weight per load case
      const cases = ctx && d.vary.weights && ctx.cases > 1 ? ctx.cases : 0;
      const samples = latinHypercube(k - 1, 3 + cases, (d.seed * 7919 + combo * 104729) >>> 0);
      samples.forEach((u, i) => {
        if (out.length >= GEN_MAX) return;
        const v: VariantParams = { ...base };
        if (d.vary.seed) v.seed = (Math.floor(u[0] * 0x7fffffff) ^ (d.seed + i + 1)) >>> 0;
        if (d.vary.symmetry) v.symmetry = SYM_OPTIONS[Math.min(3, Math.floor(u[1] * 4))];
        if (d.vary.space && ctx?.space !== 'body') v.space = u[2] < 0.5 ? 'part' : 'box';
        if (cases) v.weights = u.slice(3).map((w) => Math.round((0.25 + 0.75 * w) * 100) / 100);
        if (d.vary.similar) v.similar = GEN_SIMILAR;
        out.push(v);
      });
    }
    combo++;
  }
  return out;
}

/** number of proposals before the cap */
export function genCount(p: GenParams): number {
  return (p.mode === 'stiff' && p.massG !== undefined ? 1 : new Set(p.values).size) * new Set(p.rMins).size * new Set(p.materials).size * Math.max(1, Math.round(p.diversity?.count ?? 1));
}

/**
 * Pareto front for lighter and safer: a point is on it if no other is at most as heavy and at least as safe and
 * better in one of the two. Points without a safety factor (check failed) are never on it.
 */
export function paretoFront(points: { mass: number; sf: number | null }[]): boolean[] {
  return points.map((p, i) => {
    if (p.sf === null || !Number.isFinite(p.mass)) return false;
    return !points.some((q, j) => j !== i && q.sf !== null && q.mass <= p.mass && q.sf >= p.sf! && (q.mass < p.mass || q.sf > p.sf!));
  });
}

/** densities 0…1 as bytes (enough for the iso surface: steps of 1/255) */
export function quantize(rho: ArrayLike<number>): Uint8Array {
  const out = new Uint8Array(rho.length);
  for (let i = 0; i < rho.length; i++) out[i] = Math.round(Math.min(1, Math.max(0, rho[i])) * 255);
  return out;
}

export function dequantize(q: Uint8Array): Float32Array {
  const out = new Float32Array(q.length);
  for (let i = 0; i < q.length; i++) out[i] = q[i] / 255;
  return out;
}

/** coarse grid of the first round: this share of the voxels (edge × 1.44) */
export const GEN_COARSE = 1 / 3;
/** iterations of a fine rerun that starts from the coarse shape (instead of the full budget) */
export const GEN_FINE_ITER = 100;

/**
 * Run-time model of one proposal: t = rate · voxels · iterations · (1.45 in mode B: adjoint solve and stresses)
 * + check. The rate (s per voxel and iteration) is measured on this computer by every finished run; until then the
 * value of the reference browser (docs/generative-design.md).
 */
export const GEN_RATE0 = 1e-4;
export function estimateSeconds(voxels: number, iterations: number, mode: 'stiff' | 'light', rate = GEN_RATE0): number {
  return rate * voxels * iterations * (mode === 'light' ? 1.45 : 1) + rate * voxels * 12;
}

/** rate measured from a finished run (seconds of the optimisation, without the check) */
export function measuredRate(seconds: number, voxels: number, iterations: number, mode: 'stiff' | 'light'): number {
  return seconds / Math.max(1, voxels * (iterations * (mode === 'light' ? 1.45 : 1) + 12));
}

/**
 * Estimated time of a study: each proposal on its grid, and – coarse-then-fine – the fine reruns of the best ones
 * (at most GEN_FINE_MAX, GEN_FINE_ITER iterations each).
 */
export function estimateStudy(vs: VariantParams[], voxelsFine: number, iterations: number, rate = GEN_RATE0, fineReruns = 0): { seconds: number; allFine: number } {
  let seconds = 0, allFine = 0;
  for (const v of vs) {
    const vox = v.coarse ? voxelsFine * GEN_COARSE : voxelsFine;
    seconds += estimateSeconds(vox, v.fine ? GEN_FINE_ITER : iterations, v.mode, rate);
    allFine += estimateSeconds(voxelsFine, iterations, v.mode, rate);
  }
  const mode = vs[0]?.mode ?? 'stiff';
  seconds += Math.min(GEN_FINE_MAX, fineReruns) * estimateSeconds(voxelsFine, GEN_FINE_ITER, mode, rate);
  return { seconds, allFine };
}

/**
 * The proposals to rerun fine: the leaders of the shape groups, those on the Pareto front first, then by safety
 * factor; at most `max`. Proposals that are already fine or have a fine rerun are left out.
 */
export function fineCandidates(cards: { params: VariantParams; state: string; massG?: number; sf?: number | null }[],
  leaders: number[] | null, max = GEN_FINE_MAX): number[] {
  // steps of a volume series are previews: the user picks the one to compute fine
  const done = cards.map((c, i) => ({ c, i })).filter((x) => x.c.state === 'done' && x.c.params.coarse && !x.c.params.fine && x.c.params.sweep == null
    && !cards.some((o) => o.params.fine && o.params.from === x.i));
  const front = paretoFront(cards.map((c) => ({ mass: c.state === 'done' ? c.massG ?? Infinity : Infinity, sf: c.state === 'done' ? c.sf ?? null : null })));
  const pool = done.filter((x) => !leaders || leaders.includes(x.i));
  pool.sort((a, b) => Number(front[b.i]) - Number(front[a.i]) || (b.c.sf ?? -1) - (a.c.sf ?? -1));
  return pool.slice(0, max).map((x) => x.i);
}

/** "Von hier weiter": a new proposal that starts from proposal i (its shape), optionally fine or with a new value */
export function continueFrom(p: VariantParams, i: number, patch: Partial<VariantParams> = {}): VariantParams {
  const { seed: _s, similar: _m, coarse: _c, fine: _f, sweep: _w, ...rest } = p;
  return { ...rest, from: i, ...patch };
}

/**
 * Volume series ("Reihe"): shares of the design region (kept zones excluded), geometric from SWEEP_FROM down to
 * SWEEP_TO. Measured on the bracket of three eyes (docs/generative-design.md §2d): the useful range ends between
 * 5 and 15 % of the design region, the series stops by itself once a step is no longer one piece.
 */
export const SWEEP_FROM = 0.45;
export const SWEEP_TO = 0.03;
export const SWEEP_STEPS = 8;
/** design iterations per step (the first step: SWEEP_FIRST_ITER); 25 was too few on the cantilever (−22 % stiffness
 *  against an independent run), 40 was better than an independent run of 100 (tests/gensweep.test.ts) */
export const SWEEP_ITER = 40;
export const SWEEP_FIRST_ITER = 80;
/** coarse grid of the series: this share of the voxels of a normal run */
export const SWEEP_COARSE = 1 / 3;
/**
 * The series' safety factor is an estimate from the peak centre stress of the coarse model; the strength check of
 * the exact shape found 0.78–0.90 × the estimate (3 steps of the bracket), so the estimate is shown × 0.85.
 */
export const SWEEP_SF_FACTOR = 0.85;

export function sweepFractions(n = SWEEP_STEPS, from = SWEEP_FROM, to = SWEEP_TO): number[] {
  if (n <= 1) return [from];
  const q = Math.pow(to / from, 1 / (n - 1));
  return Array.from({ length: n }, (_, i) => from * Math.pow(q, i));
}

/** the distinct compression ratios r of a list of materials (peak stresses of the series are kept for each) */
export function sweepRatios(ratios: number[]): number[] {
  return [...new Set(ratios.map((r) => Math.round(r * 1000) / 1000))].sort((a, b) => a - b);
}

/**
 * Estimated safety factor of a series step for a material: SWEEP_SF_FACTOR · σ_allow / peak, the peak of the
 * stored ratio nearest to the material's (null without a peak).
 */
export function sweepSF(peak: number[] | undefined, ratios: number[], allow: number, ratio: number): number | null {
  if (!peak?.length || !ratios.length) return null;
  let k = 0;
  ratios.forEach((r, j) => { if (Math.abs(r - ratio) < Math.abs(ratios[k] - ratio)) k = j; });
  const p = peak[Math.min(k, peak.length - 1)];
  return p > 0 ? (SWEEP_SF_FACTOR * allow) / p : null;
}

/**
 * The steps of a series split into k interleaved chains (k = 2: steps 0, 2, 4, … and 1, 3, 5, …), each computed in
 * its own worker from much to little material. Each chain continues from its own previous step (twice the volume
 * jump); measured on the three-eye bracket: stiffness per step within 3.5 % of the single chain, still monotone,
 * 1.7× faster on four cores (docs/generative-design.md §2d).
 */
export function sweepChains(n: number, k: number): number[][] {
  const c = Math.max(1, Math.min(k, n));
  return Array.from({ length: c }, (_, j) => Array.from({ length: n }, (_, i) => i).filter((i) => i % c === j));
}

/** estimated time of a series of n steps on the coarse grid in k parallel chains: the longest chain (same rate model as estimateSeconds) */
export function estimateSweep(voxels: number, n = SWEEP_STEPS, rate = GEN_RATE0, k = 1): number {
  const vox = voxels * SWEEP_COARSE, m = Math.ceil(n / Math.max(1, Math.min(k, n)));
  return estimateSeconds(vox, SWEEP_FIRST_ITER, 'stiff', rate) + (m - 1) * estimateSeconds(vox, SWEEP_ITER, 'stiff', rate);
}
