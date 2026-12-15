/**
 * The final design mesh (manifold-3d Booleans), shared by the worker and the project loader.
 *
 * - Part mode (the design inside an imported part): (Iso − KeepVox) ∪ (Original ∩ KeepVox) – the kept zones of the
 *   part come back exactly.
 * - Design from nothing (`whole`): (JoinIso − Holes) ∪ Original – the connectors come back whole and exact. The iso
 *   surface is `joinSurface`: the kept cells take the density of their design neighbours, so where a member meets a
 *   connector it runs on into it and the union closes the joint. The earlier build subtracted the kept voxel boxes
 *   first; they overshoot the round connector by up to a cell, which left slots between member and connector, and
 *   the iso skin around the kept cells left slivers outside the boxes (docs/generative-design.md §4b). Within the
 *   kept and free cells the connectors' holes (convex hull minus connector) are cut out, so a coarse cell that holds
 *   both the wall and the bore cannot close the bore. The free cells are no longer cut as voxel boxes: a coarse free
 *   cell reaching over a connector's wall notched the joint; their density is 0, so the surface stays clear of them.
 */
import type { ManifoldToplevel } from 'manifold-3d';
import { exactDesign, type ExactStatus, type Surface } from './geometry';
import { joinSurface, voxelSurface, type TopoResult } from './optimize';
import { TAG_KEEP, TAG_VOID } from './pipeline';
import type { AvoidShape } from './setup';

type Mesh = { positions: ArrayLike<number>; indices: ArrayLike<number> };

export function designMesh(M: ManifoldToplevel, r: Pick<TopoResult, 'grid' | 'elCell' | 'rho' | 'tags' | 'surface'>, original: Mesh | null,
  opt: { whole: boolean; avoid: { shapes: AvoidShape[]; bodies: Mesh[] } }): { surface: Surface; status: ExactStatus } {
  if (opt.whole) {
    // the free cells are not cut as boxes (a coarse free cell reaching over a connector's wall would notch the
    // joint): their density is 0, and the connectors' holes are cut exactly within the kept and free cells
    const near = Float32Array.from(r.tags, (t) => (t === TAG_KEEP || t === TAG_VOID ? 1 : 0));
    const holesIn = near.some((v) => v > 0) ? voxelSurface(r.grid, r.elCell, near, 0.5, 0) : null;
    const ex = exactDesign(M, joinSurface(r.grid, r.elCell, r.rho, r.tags), original, null, opt.avoid, r.grid.h, { wholeOriginal: true, holesIn });
    // without the connectors the join surface is no design: the smoothed iso surface stays
    return ex.status === 'exact' ? ex : { surface: r.surface, status: ex.status };
  }
  const keepMask = Float32Array.from(r.tags, (t) => (t === TAG_KEEP ? 1 : 0));
  const keep = keepMask.some((v) => v > 0) ? voxelSurface(r.grid, r.elCell, keepMask, 0.5, 0) : null;
  return exactDesign(M, r.surface, original, keep, opt.avoid, r.grid.h);
}
