/**
 * Generative design, phase 2: start fields, resampling between grids, similarity penalty (finite differences through
 * the density pipeline), IoU clustering and the Latin-hypercube sampling of the proposals.
 */
import { describe, expect, it } from 'vitest';
import { runTopology } from '../src/core/analysis';
import { DEFAULT_MATERIALS } from '../src/core/materials';
import { makeChain, SIM_FREE } from '../src/core/topo/optimize';
import { TAG_DESIGN, TAG_KEEP, TAG_VOID } from '../src/core/topo/pipeline';
import { matchVolume, mulberry32, overlap, resample, startDesign, type DensityField } from '../src/core/topo/start';
import { clusterByIoU, IOU_SAME, iou, iouMatrix, paretoOrder, solidMask } from '../src/core/gen/cluster';
import { GEN_MAX, genCount, genVariants, latinHypercube, paretoFront } from '../src/core/gen/variants';
import { beam, facesWithNormal } from './helpers';

const grid = (nx: number, ny: number, nz: number, h = 1, origin: [number, number, number] = [0, 0, 0]) => ({ nx, ny, nz, h, origin });
const allCells = (n: number) => Int32Array.from({ length: n }, (_, i) => i);

describe('start field', () => {
  const g = grid(10, 6, 4);
  const n = 240;
  const elCell = allCells(n);
  const tags = Uint8Array.from({ length: n }, (_, e) => (e % 10 === 0 ? TAG_KEEP : e % 10 === 9 ? TAG_VOID : TAG_DESIGN));
  const elVol = Float64Array.from({ length: n }, (_, e) => 0.5 + (e % 3) / 4);
  const designVol = (x: Float64Array) => { let v = 0; for (let e = 0; e < n; e++) if (tags[e] === TAG_DESIGN) v += elVol[e] * x[e]; return v; };
  const vDesign = (() => { let v = 0; for (let e = 0; e < n; e++) if (tags[e] === TAG_DESIGN) v += elVol[e]; return v; })();

  it('mulberry32 is deterministic and roughly uniform', () => {
    const a = mulberry32(42), b = mulberry32(42);
    const xs = Array.from({ length: 20000 }, () => a());
    expect(xs.slice(0, 5)).toEqual(Array.from({ length: 5 }, () => b()));
    const mean = xs.reduce((s, x) => s + x, 0) / xs.length;
    expect(Math.abs(mean - 0.5)).toBeLessThan(0.01);
    expect(Math.min(...xs)).toBeGreaterThanOrEqual(0);
    expect(Math.max(...xs)).toBeLessThan(1);
  });

  it('noise keeps the start volume, the tags and is reproducible per seed', () => {
    const x0 = 0.35;
    const a = startDesign(g, elCell, tags, elVol, x0, { kind: 'noise', seed: 7, amplitude: 0.3, length: 2 });
    const b = startDesign(g, elCell, tags, elVol, x0, { kind: 'noise', seed: 7, amplitude: 0.3, length: 2 });
    const c = startDesign(g, elCell, tags, elVol, x0, { kind: 'noise', seed: 8, amplitude: 0.3, length: 2 });
    expect(a).toEqual(b);
    expect(a).not.toEqual(c);
    expect(designVol(a) / vDesign).toBeCloseTo(x0, 9);
    expect(designVol(c) / vDesign).toBeCloseTo(x0, 9);
    for (let e = 0; e < n; e++) {
      if (tags[e] === TAG_KEEP) expect(a[e]).toBe(1);
      if (tags[e] === TAG_VOID) expect(a[e]).toBe(0);
      expect(a[e]).toBeGreaterThanOrEqual(0);
      expect(a[e]).toBeLessThanOrEqual(1);
    }
    // amplitude: the spread is close to the requested standard deviation (clipping at 0 / 1 trims a little)
    const d = Array.from(a).filter((_, e) => tags[e] === TAG_DESIGN);
    const m = d.reduce((s, v) => s + v, 0) / d.length;
    const sd = Math.sqrt(d.reduce((s, v) => s + (v - m) ** 2, 0) / d.length);
    expect(sd).toBeGreaterThan(0.2);
    expect(sd).toBeLessThan(0.32);
    const u = startDesign(g, elCell, tags, elVol, x0);
    expect(Array.from(u).filter((_, e) => tags[e] === TAG_DESIGN).every((v) => v === x0)).toBe(true);
  });

  it('matchVolume hits the target by shifting the field', () => {
    const x = Float64Array.from({ length: n }, (_, e) => (e * 37 % 17) / 17);
    const design = Array.from({ length: n }, (_, e) => e).filter((e) => tags[e] === TAG_DESIGN);
    matchVolume(x, design, elVol, 0.2 * vDesign);
    expect(designVol(x) / vDesign).toBeCloseTo(0.2, 9);
  });

  it('resamples exactly on the same grid and reproduces a linear field on another grid', () => {
    const rho = Float64Array.from(elCell, (c) => (c % 10) / 10);
    const src: DensityField = { grid: g, elCell, rho };
    expect(Array.from(resample(src, g, elCell))).toEqual(Array.from(rho));
    // finer grid inside the source (away from the border, where the outside counts as void)
    const lin = (x: number, y: number, z: number) => 0.1 + 0.05 * x + 0.02 * y - 0.03 * z;
    const big = grid(20, 20, 20, 1);
    const bigCells = allCells(8000);
    const srcLin: DensityField = { grid: big, elCell: bigCells, rho: Float64Array.from(bigCells, (c) => lin(c % 20 + 0.5, Math.floor(c / 20) % 20 + 0.5, Math.floor(c / 400) + 0.5)) };
    const fine = grid(10, 10, 10, 0.5, [5, 5, 5]);
    const r = resample(srcLin, fine, allCells(1000));
    for (let c = 0; c < 1000; c++) {
      const p = [5 + (c % 10 + 0.5) * 0.5, 5 + (Math.floor(c / 10) % 10 + 0.5) * 0.5, 5 + (Math.floor(c / 100) + 0.5) * 0.5];
      expect(r[c]).toBeCloseTo(lin(p[0], p[1], p[2]), 10);
    }
  });

  it('a field start keeps the earlier shape and the volume', () => {
    const rho = Float64Array.from(elCell, (c) => (c % 10 < 4 ? 1 : 0));
    const x = startDesign(g, elCell, tags, elVol, 0.4, { kind: 'field', field: { grid: g, elCell, rho } });
    expect(designVol(x) / vDesign).toBeCloseTo(0.4, 9);
    // the solid columns stay the denser ones
    let inS = 0, inV = 0, nS = 0, nV = 0;
    for (let e = 0; e < n; e++) if (tags[e] === TAG_DESIGN) { if (rho[e] > 0.5) { inS += x[e]; nS++; } else { inV += x[e]; nV++; } }
    expect(inS / nS).toBeGreaterThan(inV / nV + 0.5);
  });
});

describe('similarity penalty', () => {
  it('overlap gradient through the density pipeline matches finite differences', () => {
    const g = grid(8, 5, 3);
    const n = 120;
    const elCell = allCells(n);
    const tags = Uint8Array.from({ length: n }, (_, e) => (e % 8 === 0 ? TAG_KEEP : TAG_DESIGN));
    const elVol = Float64Array.from({ length: n }, (_, e) => 0.6 + (e % 4) / 10);
    const { chain } = makeChain(g, elCell, tags, { filter: 'gauss', rMin: 2, projection: true, beta: 4 });
    const rnd = mulberry32(3);
    const refs = [Float64Array.from({ length: n }, () => rnd()), Float64Array.from({ length: n }, () => (rnd() > 0.5 ? 1 : 0))];
    const x = Float64Array.from({ length: n }, () => 0.2 + 0.6 * rnd());
    const f = (xx: Float64Array) => overlap(chain.forward(xx), refs, elVol).s.reduce((a, b) => a + b, 0);
    const o = overlap(chain.forward(x), refs, elVol);
    const dRho = new Float64Array(n);
    for (const ds of o.ds) for (let e = 0; e < n; e++) dRho[e] += ds[e];
    const gx = new Float64Array(n);
    chain.backward(dRho, gx);
    const eps = 1e-6;
    let worst = 0;
    for (const e of [1, 9, 17, 30, 45, 61, 77, 99, 113]) {
      const xp = Float64Array.from(x), xm = Float64Array.from(x);
      xp[e] += eps; xm[e] -= eps;
      const fd = (f(xp) - f(xm)) / (2 * eps);
      worst = Math.max(worst, Math.abs(fd - gx[e]) / Math.max(1e-8, Math.abs(fd)));
    }
    expect(worst).toBeLessThan(1e-5);
    // a design that is the reference itself covers all of it
    expect(overlap(refs[1], [refs[1]], elVol).s[0]).toBeCloseTo(1, 12);
  });

  const PLA = DEFAULT_MATERIALS[0];
  const m = beam(40, 4, 12);
  const inp = { mesh: m, material: PLA, voxelSize: 1, selfWeight: false, fixed: facesWithNormal(m, 0, -1), loads: [{ triangles: facesWithNormal(m, 0, 1), kg: 5 }] };

  it('pushes a second design away from the first and echoes the start', () => {
    const a = runTopology(inp, { volume: 0.4, maxIter: 100 }, () => {});
    const b = runTopology(inp, { volume: 0.4, maxIter: 100, similarTo: { fields: [a], weight: 1 } }, () => {});
    const c = runTopology(inp, { volume: 0.4, maxIter: 100, start: { kind: 'noise', seed: 5, amplitude: 0.3, length: 2 } }, () => {});
    expect(a.start).toEqual({ kind: 'uniform' });
    expect(c.start).toEqual({ kind: 'noise', seed: 5, amplitude: 0.3, length: 2 });
    for (const r of [b, c]) expect(Math.abs(r.volume - 0.4)).toBeLessThan(0.01);
    const iouB = iouMatrix([a, b])[0][1];
    // only the overlap above SIM_FREE costs: the second design covers about that share of the first
    expect(b.similarity!).toBeLessThan(SIM_FREE + 0.1);
    expect(a.similarity).toBeUndefined();
    expect(iouB).toBeLessThan(0.95);
    // the penalty costs stiffness, but not much
    expect(b.compliance / a.compliance).toBeLessThan(1.5);
    // "Von hier weiter": a sharp field start from a reproduces it closely in few iterations
    const d = runTopology(inp, { volume: 0.4, maxIter: 30, start: { kind: 'field', field: a, betaStart: 8 } }, () => {});
    // it stays in the same shape group of the gallery
    expect(iouMatrix([a, d])[0][1]).toBeGreaterThan(IOU_SAME);
    // after 30 iterations a few solid bits still hang on grey density only; they are removed as loose pieces
    // (3 % of the solid), which costs the model the stiffness the grey links gave them: 1.17× (before: < 1.1)
    expect(d.islands!).toBeLessThan(0.05);
    expect(d.compliance / a.compliance).toBeLessThan(1.2);
  }, 120000);
});

describe('clustering', () => {
  it('IoU and leader clustering', () => {
    const a = Uint8Array.from([1, 1, 0, 0, 1]), b = Uint8Array.from([1, 1, 0, 0, 0]), z = new Uint8Array(5);
    expect(iou(a, a)).toBe(1);
    expect(iou(a, b)).toBeCloseTo(2 / 3, 12);
    expect(iou(b, Uint8Array.from([0, 0, 1, 1, 0]))).toBe(0);
    expect(iou(z, z)).toBe(1);
    const m = [[1, 0.9, 0.2, 0.85], [0.9, 1, 0.1, 0.7], [0.2, 0.1, 1, 0.3], [0.85, 0.7, 0.3, 1]];
    const g = clusterByIoU(m, [1, 0, 2, 3], 0.8);
    expect(g.leaders).toEqual([1, 2, 3]);
    expect(g.group).toEqual([0, 0, 1, 2]);
    const items = [{ mass: 5, sf: 2, ok: true }, { mass: 4, sf: 1, ok: true }, { mass: 3, sf: 3, ok: true }, { mass: 1, sf: null, ok: false }];
    expect(paretoOrder(items, paretoFront(items))).toEqual([2, 1, 0]);
  });

  it('compares fields on different grids through the coarsest one', () => {
    const coarse: DensityField = { grid: grid(4, 4, 4, 2), elCell: allCells(64), rho: Float64Array.from(allCells(64), (c) => (c % 4 < 2 ? 1 : 0)) };
    const fine: DensityField = { grid: grid(8, 8, 8, 1), elCell: allCells(512), rho: Float64Array.from(allCells(512), (c) => (c % 8 < 4 ? 1 : 0)) };
    expect(iouMatrix([coarse, fine])[0][1]).toBeGreaterThan(0.95);
    const mask = solidMask(fine, coarse);
    expect(mask.reduce((s, v) => s + v, 0)).toBe(32);
  });
});

describe('Latin hypercube sampling of the proposals', () => {
  it('uses every stratum once per dimension and is seeded', () => {
    const k = 7, s = latinHypercube(k, 4, 99);
    for (let d = 0; d < 4; d++) {
      const strata = s.map((u) => Math.floor(u[d] * k)).sort((a, b) => a - b);
      expect(strata).toEqual([0, 1, 2, 3, 4, 5, 6]);
    }
    expect(latinHypercube(k, 4, 99)).toEqual(s);
    expect(latinHypercube(k, 4, 100)).not.toEqual(s);
  });

  it('adds varied proposals after the plain one, capped', () => {
    const p = { mode: 'stiff' as const, values: [0.3], rMins: [null], materials: ['pla'], diversity: { count: 4, seed: 1, vary: { seed: true, weights: true, symmetry: false, space: true, similar: true } } };
    const v = genVariants(p, { cases: 2, symmetry: [false, false, false], space: 'part' });
    expect(v).toHaveLength(4);
    expect(genCount(p)).toBe(4);
    expect(v[0]).toEqual({ mode: 'stiff', value: 0.3, rMin: null, material: 'pla' });
    const seeds = new Set(v.slice(1).map((x) => x.seed));
    expect(seeds.size).toBe(3);
    for (const x of v.slice(1)) {
      expect(x.weights).toHaveLength(2);
      for (const w of x.weights!) { expect(w).toBeGreaterThanOrEqual(0.25); expect(w).toBeLessThanOrEqual(1); }
      expect(['part', 'box']).toContain(x.space);
      expect(x.similar).toBeGreaterThan(0);
      expect(x.symmetry).toBeUndefined();
    }
    // one load case: no weights to vary
    expect(genVariants(p, { cases: 1, symmetry: [false, false, false], space: 'part' })[1].weights).toBeUndefined();
    const many = genVariants({ ...p, values: [0.2, 0.3, 0.4, 0.5, 0.6, 0.7, 0.8], diversity: { ...p.diversity, count: 5 } });
    expect(many).toHaveLength(GEN_MAX);
  });
});
