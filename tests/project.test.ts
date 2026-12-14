import { describe, expect, it } from 'vitest';
import { runAnalysis } from '../src/core/analysis';
import { DEFAULT_LIMITS } from '../src/core/evaluate';
import { DEFAULT_MATERIALS } from '../src/core/materials';
import { evaluateScenario } from '../src/core/whatif';
import { decodeProject, encodeProject, migrateStudy, packBinary, ProjectError, unpackBinary, type ProjectData, type ProjectVariant } from '../src/app/project';
import type { GenParams } from '../src/core/gen/variants';
import { quantize } from '../src/core/gen/variants';
import { beam, facesWithNormal } from './helpers';

describe('project file', () => {
  it('binary packing round trip keeps typed arrays bit-identical', () => {
    const obj = { a: new Float64Array([1.5, -2, Math.PI]), b: [new Uint8Array([1, 2, 3]), new Int32Array([-7])], c: 'x', inf: Infinity, n: null };
    const back = unpackBinary(packBinary(obj)) as typeof obj;
    expect(back.a).toEqual(obj.a);
    expect(back.a).toBeInstanceOf(Float64Array);
    expect(back.b[0]).toEqual(obj.b[0]);
    expect(back.b[1]).toEqual(obj.b[1]);
    expect(back.inf).toBe(Infinity);
    expect(back.n).toBeNull();
  });

  it('saves and reopens a project with its result (no recomputation needed)', async () => {
    const m = beam(60, 10, 10);
    const sup = facesWithNormal(m, 0, -1), ld = facesWithNormal(m, 0, 1);
    const r = runAnalysis({ mesh: m, material: DEFAULT_MATERIALS[0], mode: 'fast', selfWeight: true, fixed: sup, loads: [{ triangles: ld, kg: 2 }] });
    const { fe: _fe, ...pub } = r;
    const p: ProjectData = {
      name: 'beam.stl', mesh: m, bodies: 1, material: DEFAULT_MATERIALS[0], limits: DEFAULT_LIMITS, mode: 'fast', selfWeight: true,
      supports: [{ type: 'fixed', triangles: sup, axes: [true, false, true], bed: 'steel' }], loads: [{ triangles: ld, kg: 2, dir: 'down', via: 'alu' }], result: pub,
    };
    const bytes = await encodeProject(p);
    const q = await decodeProject(bytes);
    expect(q.mesh.positions).toEqual(m.positions);
    expect(q.mesh.indices).toEqual(m.indices);
    expect(q.supports).toEqual(p.supports);
    expect(q.loads).toEqual(p.loads);
    expect(q.result!.data.display.sG).toEqual(pub.data.display.sG);
    expect(q.result!.holdsKg).toBe(pub.holdsKg);
    const ev = evaluateScenario(q.result!.data, { kg: 2, material: DEFAULT_MATERIALS[0], limits: DEFAULT_LIMITS });
    expect(ev.maxStress).toBe(r.maxStress);
  });

  it('rejects foreign files', async () => {
    await expect(decodeProject(new Uint8Array([1, 2, 3, 4]))).rejects.toBeInstanceOf(ProjectError);
  });
  it('keeps the generative design (version 4) and opens older files without one', async () => {
    const m = beam(20, 10, 10);
    const base: ProjectData = { name: 'b', mesh: m, bodies: 1, material: DEFAULT_MATERIALS[0], limits: DEFAULT_LIMITS, mode: 'fast', selfWeight: false, supports: [], loads: [], result: null };
    // a project without study (as written by version 2) has none after reading
    expect((await decodeProject(await encodeProject(base))).gen).toBeUndefined();
    const n = 8;
    const rho = Float32Array.from({ length: n }, (_, i) => i / (n - 1));
    const v: ProjectVariant = {
      params: { mode: 'stiff', value: 0.25, rMin: null, material: 'pla', seed: 7, weights: [1, 0.5], symmetry: [false, true, false], space: 'box', similar: 0.5, from: 0, fine: true, overhang: { axis: 2, up: 1 } }, materialName: 'PLA', state: 'done', massG: 3.2, stiff: 0.8, sf: 2.4,
      stored: {
        volume: 0.25, sfTarget: 2,
        res: {
          grid: { nx: 2, ny: 2, nz: 2, h: 1, origin: [0, 0, 0] }, elCell: Int32Array.from({ length: n }, (_, i) => i), tags: new Uint8Array(n).fill(1),
          rhoQ: quantize(rho), target: 0.25, volume: 0.25, volumeSolid: 0.25, compliance0: 1, compliance: 1.25, history: [], mode: 'stiff', iterations: 10,
          converged: true, method: { optimizer: 'mma', filter: 'gauss', rMin: 1, projection: true, betaEnd: 16, eta: 0.5 }, voxels: n, voxelSize: 1,
          solidVolume: 8, massG: 10, seconds: 1, hints: [], domainVolume: 8, domainMassG: 10,
        },
      },
    };
    const bad = { ...v, params: { ...v.params, mode: 'x' } } as unknown as ProjectVariant;
    const broken: ProjectVariant = { ...v, stored: { ...v.stored!, res: { ...v.stored!.res, rhoQ: new Uint8Array(3) } } };
    const params: GenParams = { mode: 'stiff', values: [0.25, 0.35], rMins: [null], materials: ['pla'], diversity: { count: 3, seed: 11, vary: { seed: true, weights: false, symmetry: true, space: false, similar: true } }, coarseFine: true };
    const q = await decodeProject(await encodeProject({ ...base, gen: { params, variants: [v, bad, broken, { ...v, state: 'queued', stored: undefined }] } }));
    const st = q.gen!.variants;
    expect(q.gen!.params).toEqual(params);
    expect(st).toHaveLength(3);
    expect(st[0].params).toEqual(v.params);
    expect(st[0].stored!.res.rhoQ).toEqual(v.stored!.res.rhoQ);
    expect(st[0].sf).toBe(2.4);
    // densities that do not fit the grid: the variant stays listed but can no longer be opened
    expect(st[1].state).toBe('failed');
    expect(st[1].stored).toBeUndefined();
    expect(st[2].state).toBe('queued');
    expect(migrateStudy('nope')).toBeUndefined();
    // a version-3 file (keys designSetup and study) is migrated
    const doc3 = { format: 'breakpoint', version: 3, ...base, designSetup: { mode: 'light', volume: 0.3, sfTarget: 3 }, study: [v] };
    const gz = new Uint8Array(await new Response(new Blob([packBinary(doc3) as BlobPart]).stream().pipeThrough(new CompressionStream('gzip'))).arrayBuffer());
    const q3 = await decodeProject(gz);
    expect(q3.gen!.variants).toHaveLength(1);
    expect(q3.gen!.variants[0].stored!.res.rhoQ).toEqual(v.stored!.res.rhoQ);
    expect(q3.gen!.params).toBeUndefined();
    expect(q3.topoSetup!.mode).toBe('light');
    expect(q3.topoSetup!.sfTarget).toBe(3);
  });

  it('keeps a volume series: steps with their peak stresses and the series data; bad series data is dropped', async () => {
    const m = beam(20, 10, 10);
    const base: ProjectData = { name: 'b', mesh: m, bodies: 1, material: DEFAULT_MATERIALS[0], limits: DEFAULT_LIMITS, mode: 'fast', selfWeight: false, supports: [], loads: [], result: null };
    const step = (i: number): ProjectVariant => ({ params: { mode: 'stiff', value: 0.4 - 0.1 * i, rMin: null, material: 'pla', coarse: true, sweep: i }, materialName: 'PLA', state: 'done', massG: 30 - 10 * i, stiff: 0.5, sf: null, peak: [10 + i, 12 + i] });
    const fine: ProjectVariant = { params: { mode: 'stiff', value: 0.2, rMin: null, material: 'petg', fine: true, from: 2 }, materialName: 'PETG', state: 'done', massG: 11, sf: 3.1 };
    const sweep = { ratios: [1, 1.3], density: 1.24, total: 3 };
    const q = await decodeProject(await encodeProject({ ...base, gen: { variants: [step(0), step(1), step(2), fine], sweep } }));
    expect(q.gen!.sweep).toEqual(sweep);
    expect(q.gen!.variants.map((v) => v.params.sweep)).toEqual([0, 1, 2, undefined]);
    expect(q.gen!.variants[1].peak).toEqual([11, 13]);
    expect(q.gen!.variants[3].params.from).toBe(2);
    // series data without ratios or density: the steps stay as proposals, the series view is not offered
    const bad = await decodeProject(await encodeProject({ ...base, gen: { variants: [step(0)], sweep: { ratios: [], density: 1.24, total: 1 } } }));
    expect(bad.gen!.sweep).toBeUndefined();
    expect(bad.gen!.variants).toHaveLength(1);
  });
});
