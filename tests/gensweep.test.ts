/**
 * Volume series ("Reihe", generative design): mode A at several shares from more to less material, each step
 * starting from the previous design (sweepTopology). Checks: the shares are met, mass and stiffness fall
 * monotonically, the continuation is at least as good as independent runs for fewer iterations, the peak stress is
 * independent of E (so the safety factor of any material follows from it) and equals a direct recomputation.
 */
import { appendFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { runTopology, sweepTopology, type TopologyResult } from '../src/core/analysis';
import { buildLevel } from '../src/core/fem';
import { buildHex8 } from '../src/core/hex8';
import { DEFAULT_MATERIALS } from '../src/core/materials';
import { centreStress } from '../src/core/topo/stress';
import { peakStress } from '../src/core/topo/optimize';
import { beam, facesWithNormal } from './helpers';

const PLA = DEFAULT_MATERIALS.find((m) => m.id === 'pla')!;
const LOG = process.env.GENSWEEP_LOG;
const m = beam(40, 6, 12);
const inp = { mesh: m, material: PLA, voxelSize: 1, selfWeight: false, fixed: facesWithNormal(m, 0, -1), loads: [{ triangles: facesWithNormal(m, 0, 1), kg: 5 }] };
const VOLS = [0.5, 0.4, 0.32, 0.25];
const stiff = (r: TopologyResult) => r.compliance0 / r.compliance;

describe('volume series', () => {
  let steps: TopologyResult[] = [];
  let seconds = 0;
  it('meets every share; mass and stiffness fall from step to step', () => {
    const t = performance.now();
    const seen: number[] = [];
    steps = sweepTopology(inp, { volume: 0.5 }, { volumes: VOLS, maxIter: 40, firstIter: 60, ratios: [1, 1.3], onStep: (i) => seen.push(i) });
    seconds = (performance.now() - t) / 1000;
    expect(steps).toHaveLength(VOLS.length);
    expect(seen).toEqual([0, 1, 2, 3]);
    steps.forEach((r, i) => {
      expect(Math.abs(r.volume - VOLS[i])).toBeLessThan(0.02 * VOLS[i] + 1e-3);
      expect(r.connected).toBe(true);
      expect(r.stressPeak).toHaveLength(2);
      if (i > 0) {
        expect(r.volumeSolid).toBeLessThan(steps[i - 1].volumeSolid);
        expect(stiff(r)).toBeLessThan(stiff(steps[i - 1]));
        // the later steps start from the previous design with a sharper projection
        expect(r.start).toEqual({ kind: 'field', betaStart: 4 });
        expect(r.stressPeak![0]).toBeGreaterThan(steps[i - 1].stressPeak![0] * 0.95);
      }
    });
    if (LOG) appendFileSync(LOG, `series ${seconds.toFixed(1)} s: ${steps.map((r) => `v ${r.volume.toFixed(3)} solid ${r.volumeSolid.toFixed(3)} stiff ${stiff(r).toFixed(4)} it ${r.iterations} peak ${r.stressPeak!.map((p) => p.toFixed(2))}`).join(' | ')}\n`);
  }, 600_000);

  it('the last step is as stiff as an independent run, for fewer iterations', () => {
    const last = steps[steps.length - 1];
    const t = performance.now();
    const ind = runTopology(inp, { volume: VOLS[VOLS.length - 1], maxIter: 100 });
    const sInd = (performance.now() - t) / 1000;
    expect(stiff(last)).toBeGreaterThan(0.95 * stiff(ind));
    const itSeries = steps.reduce((a, r) => a + r.iterations, 0);
    if (LOG) appendFileSync(LOG, `last step stiff ${stiff(last).toFixed(4)} vs independent ${stiff(ind).toFixed(4)} (it ${ind.iterations}, ${sInd.toFixed(1)} s); series it ${itSeries}, ${seconds.toFixed(1)} s for ${steps.length} steps\n`);
    // four shapes for the design iterations of about two independent runs (measured: 180 against 100 for one run)
    expect(itSeries).toBeLessThan(2.2 * ind.iterations);
  }, 600_000);

  it('peak stress does not depend on E: a stiffer material only scales the compliance', () => {
    const stiffer = { ...PLA, id: 'pla2x', E: 2 * PLA.E };
    const a = sweepTopology(inp, { volume: 0.5 }, { volumes: [0.4], maxIter: 30, firstIter: 30 });
    const b = sweepTopology({ ...inp, material: stiffer }, { volume: 0.5 }, { volumes: [0.4], maxIter: 30, firstIter: 30 });
    expect(Math.abs(b[0].stressPeak![0] / a[0].stressPeak![0] - 1)).toBeLessThan(1e-6);
    expect(Math.abs(b[0].compliance / a[0].compliance - 0.5)).toBeLessThan(1e-6);
    let d = 0;
    for (let e = 0; e < a[0].rho.length; e++) d = Math.max(d, Math.abs(a[0].rho[e] - b[0].rho[e]));
    expect(d).toBeLessThan(1e-6);
  }, 600_000);

  it('relative shares count only the design region (kept zones excluded)', () => {
    const r = sweepTopology(inp, { volume: 0.5 }, { volumes: [0.3], maxIter: 20, firstIter: 20, relative: true });
    // without a set-up there are no kept zones: the share is the given one
    expect(Math.abs(r[0].target - 0.3)).toBeLessThan(1e-9);
  }, 600_000);
});

describe('peakStress', () => {
  it('equals the largest centre stress (full material, von Mises) of a displacement field', () => {
    const nx = 4, ny = 3, nz = 2;
    const hex = buildHex8(0.35);
    const L = buildLevel(nx, ny, nz, 1, new Float64Array(nx * ny * nz).fill(1), hex.K, 2000, true);
    const u = new Float64Array(L.nNodes * 3).map((_, i) => Math.sin(1.7 * i) * 1e-3);
    const spec = { S: hex.Scenter, E: 2000, h: 1, allow: 30, ratio: 1 };
    const set = Int32Array.from({ length: L.nEl }, (_, e) => e);
    const ref = Math.max(...centreStress(L, u, spec));
    const [p1] = peakStress(L, [u], new Float64Array(L.nEl).fill(1), set, spec, [1]);
    expect(Math.abs(p1 / ref - 1)).toBeLessThan(1e-12);
    // relaxation: ρ̄ = 0.25 everywhere scales by 0.25^0.5
    const [p2] = peakStress(L, [u], new Float64Array(L.nEl).fill(0.25), set, spec, [1]);
    expect(Math.abs(p2 / ref - 0.5)).toBeLessThan(1e-12);
  });
});
