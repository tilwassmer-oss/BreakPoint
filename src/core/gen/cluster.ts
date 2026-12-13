/**
 * Grouping of generative-design proposals by shape (phase 2). Two proposals are "the same topology" when their solid
 * regions (ρ̄ ≥ 0.5) overlap strongly: IoU = |A ∩ B| / |A ∪ B| on a common grid (the coarsest of the proposals, all
 * resampled trilinearly in world coordinates, topo/start.ts).
 *
 * Leader clustering: the proposals are visited in the given order (Pareto front first, then lighter first); each joins
 * the first group whose leader it resembles (IoU ≥ threshold), otherwise it leads a new group. The gallery shows the
 * leaders; the members stay reachable.
 */
import { resample, type DensityField } from '../topo/start';

/** default IoU above which two proposals count as one shape (calibrated on the bracket, docs/generative-design.md) */
export const IOU_SAME = 0.8;

/** the common grid: the coarsest field's grid and cells */
export function commonGrid(fields: DensityField[]): Pick<DensityField, 'grid' | 'elCell'> {
  let best = fields[0];
  for (const f of fields) if (f.grid.h > best.grid.h) best = f;
  return { grid: best.grid, elCell: best.elCell };
}

/** solid cells (ρ̄ ≥ 0.5) of a field on the given grid */
export function solidMask(f: DensityField, on: Pick<DensityField, 'grid' | 'elCell'>): Uint8Array {
  const r = resample(f, on.grid, on.elCell);
  return Uint8Array.from(r, (v) => (v >= 0.5 ? 1 : 0));
}

export function iou(a: Uint8Array, b: Uint8Array): number {
  let i = 0, u = 0;
  for (let e = 0; e < a.length; e++) {
    if (a[e] && b[e]) i++;
    if (a[e] || b[e]) u++;
  }
  return u ? i / u : 1;
}

/** IoU of every pair (symmetric, 1 on the diagonal) */
export function iouMatrix(fields: DensityField[]): number[][] {
  if (!fields.length) return [];
  const on = commonGrid(fields);
  const masks = fields.map((f) => solidMask(f, on));
  return masks.map((a, i) => masks.map((b, j) => (i === j ? 1 : iou(a, b))));
}

export interface Grouping {
  /** group of each proposal (index of the group) */
  group: number[];
  /** leader (proposal index) of each group */
  leaders: number[];
}

/**
 * Leader clustering in the given visiting order (indices into the IoU matrix); proposals not in `order` (failed ones)
 * get group −1.
 */
export function clusterByIoU(m: number[][], order: number[], threshold = IOU_SAME): Grouping {
  const group = m.map(() => -1);
  const leaders: number[] = [];
  for (const i of order) {
    const g = leaders.findIndex((l) => m[i][l] >= threshold);
    if (g >= 0) group[i] = g;
    else { group[i] = leaders.length; leaders.push(i); }
  }
  return { group, leaders };
}

/** visiting order: Pareto front first, then by mass (lighter first); items without a result are left out */
export function paretoOrder(items: { mass: number; sf: number | null; ok: boolean }[], front: boolean[]): number[] {
  return items.map((_, i) => i).filter((i) => items[i].ok)
    .sort((a, b) => Number(front[b]) - Number(front[a]) || items[a].mass - items[b].mass);
}
