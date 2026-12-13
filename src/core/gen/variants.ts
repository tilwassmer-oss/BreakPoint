/**
 * Variant study of the generative design (v2, phase 5): the variants of a parameter study, the Pareto front of mass
 * against safety factor, and the compact density format of a stored variant.
 */

export const GEN_MAX = 12;
/** parameter lists offered (spec v2 §5) */
export const GEN_VOLUMES = [0.15, 0.25, 0.35, 0.5];
export const GEN_SFS = [1.5, 2, 3];

export interface GenParams {
  mode: 'stiff' | 'light';
  /** mode A: shares of material; mode B: safety factors */
  values: number[];
  /** smallest member thicknesses, mm (null = automatic) */
  rMins: (number | null)[];
  /** material ids */
  materials: string[];
}

export interface VariantParams {
  mode: 'stiff' | 'light';
  /** mode A: share of material, mode B: safety factor */
  value: number;
  rMin: number | null;
  material: string;
}

/** all combinations, at most GEN_MAX (the first ones in the order value × rMin × material) */
export function genVariants(p: GenParams): VariantParams[] {
  const out: VariantParams[] = [];
  const values = [...new Set(p.values)].sort((a, b) => a - b);
  const rMins = [...new Set(p.rMins)];
  const mats = [...new Set(p.materials)];
  for (const material of mats) for (const rMin of rMins) for (const value of values) {
    if (out.length < GEN_MAX) out.push({ mode: p.mode, value, rMin, material });
  }
  return out;
}

/** Essential generative design: n proposals with the goal's value spread evenly over a sensible range
 *  (stiff: share of material 15–50 %, light: safety factor 1.5–3), rounded to two decimals */
export function essentialValues(mode: 'stiff' | 'light', n: number): number[] {
  const [a, b] = mode === 'stiff' ? [0.15, 0.5] : [1.5, 3];
  return Array.from({ length: n }, (_, i) => Math.round((a + ((b - a) * i) / Math.max(1, n - 1)) * 100) / 100);
}

/** number of combinations before the cap */
export function genCount(p: GenParams): number {
  return new Set(p.values).size * new Set(p.rMins).size * new Set(p.materials).size;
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
