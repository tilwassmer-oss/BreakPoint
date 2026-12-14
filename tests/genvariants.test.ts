import { describe, expect, it } from 'vitest';
import { dequantize, paretoFront, quantize, GEN_MAX, genCount, genVariants, fineCandidates, continueFrom, sweepFractions, sweepRatios, sweepSF, estimateSweep, sweepChains, SWEEP_FROM, SWEEP_TO, SWEEP_SF_FACTOR } from '../src/core/gen/variants';

describe('Generative design: variants, Pareto front, stored densities', () => {
  it('combines values × rMin × material, at most GEN_MAX', () => {
    const v = genVariants({ mode: 'stiff', values: [0.5, 0.15, 0.25], rMins: [null, 2], materials: ['pla'] });
    expect(v.length).toBe(6);
    expect(v.map((x) => x.value)).toEqual([0.15, 0.25, 0.5, 0.15, 0.25, 0.5]);
    expect(v[3].rMin).toBe(2);
    const big = { mode: 'light' as const, values: [1.5, 2, 3], rMins: [null, 2], materials: ['a', 'b', 'c'] };
    expect(genCount(big)).toBe(18);
    expect(genVariants(big).length).toBe(18);
    // three shapes per combination would be 54: capped
    const many = { ...big, diversity: { count: 3, seed: 1, vary: { seed: true, weights: false, symmetry: false, space: false, similar: true } } };
    expect(genCount(many)).toBe(54);
    expect(genVariants(many).length).toBe(GEN_MAX);
  });

  it('marks the variants no other beats in mass and safety', () => {
    const f = paretoFront([
      { mass: 10, sf: 2 }, // front
      { mass: 12, sf: 1.8 }, // dominated by the first
      { mass: 15, sf: 3 }, // front
      { mass: 15, sf: 3 }, // equal to the one before: both stay
      { mass: 8, sf: null }, // no check
      { mass: 20, sf: 2.5 }, // dominated by 15/3
    ]);
    expect(f).toEqual([true, false, true, true, false, false]);
  });

  it('stores densities as bytes within 1/510', () => {
    const r = Float64Array.from({ length: 1000 }, (_, i) => (i / 999) ** 2);
    const back = dequantize(quantize(r));
    for (let i = 0; i < r.length; i++) expect(Math.abs(back[i] - r[i])).toBeLessThanOrEqual(1 / 510 + 1e-9);
    expect(quantize([-1, 2])).toEqual(Uint8Array.of(0, 255));
  });
  it('gives every proposal the same goal: one SF, or one mass budget that replaces the share list', () => {
    const div = { count: 4, seed: 1, vary: { seed: true, weights: true, symmetry: false, space: false, similar: true } };
    const light = genVariants({ mode: 'light', values: [2.5], rMins: [null], materials: ['pla'], diversity: div });
    expect(light.length).toBe(4);
    expect(light.every((v) => v.value === 2.5 && v.massG === undefined)).toBe(true);
    // different random starts, kept apart from the earlier ones (the first is the plain run)
    expect(new Set(light.map((v) => v.seed)).size).toBe(4);
    expect(light.slice(1).every((v) => v.similar)).toBe(true);
    const mass = { mode: 'stiff' as const, values: [0.2, 0.3, 0.4], massG: 42, rMins: [null], materials: ['pla'], diversity: div };
    expect(genCount(mass)).toBe(4);
    const vs = genVariants(mass);
    expect(vs.length).toBe(4);
    expect(vs.every((v) => v.massG === 42)).toBe(true);
    // the mass budget is a stiff-mode goal only
    expect(genVariants({ ...mass, mode: 'light' }).every((v) => v.massG === undefined)).toBe(true);
  });

  it('volume series: geometric shares, distinct ratios, SF estimate from the nearest ratio, time estimate', () => {
    const f = sweepFractions(8);
    expect(f.length).toBe(8);
    expect(f[0]).toBeCloseTo(SWEEP_FROM, 12);
    expect(f[7]).toBeCloseTo(SWEEP_TO, 12);
    for (let i = 2; i < 8; i++) expect(f[i] / f[i - 1]).toBeCloseTo(f[1] / f[0], 12);
    expect(sweepFractions(1)).toEqual([SWEEP_FROM]);
    expect(sweepRatios([1.3, 1, 1.30004, 1.2])).toEqual([1, 1.2, 1.3]);
    // peaks for r = 1 and r = 1.3: the material with r = 1.25 takes the 1.3 peak
    expect(sweepSF([10, 20], [1, 1.3], 40, 1.25)).toBeCloseTo((SWEEP_SF_FACTOR * 40) / 20, 12);
    expect(sweepSF([10, 20], [1, 1.3], 40, 1)).toBeCloseTo((SWEEP_SF_FACTOR * 40) / 10, 12);
    expect(sweepSF(undefined, [1], 40, 1)).toBeNull();
    expect(sweepSF([0], [1], 40, 1)).toBeNull();
    expect(estimateSweep(30000, 8)).toBeGreaterThan(estimateSweep(30000, 4));
    // two parallel chains: the time of the longer chain (4 of 8 steps) = one chain of 4 steps
    expect(estimateSweep(30000, 8, undefined, 2)).toBeCloseTo(estimateSweep(30000, 4), 9);
    expect(estimateSweep(30000, 7, undefined, 2)).toBeCloseTo(estimateSweep(30000, 4), 9);
  });

  it('volume series in parallel chains: interleaved, every step once, from much to little material in each', () => {
    expect(sweepChains(8, 2)).toEqual([[0, 2, 4, 6], [1, 3, 5, 7]]);
    expect(sweepChains(5, 1)).toEqual([[0, 1, 2, 3, 4]]);
    expect(sweepChains(2, 4)).toEqual([[0], [1]]);
    for (const [n, k] of [[8, 3], [7, 2], [1, 2]]) {
      const c = sweepChains(n, k);
      expect(c.flat().sort((a, b) => a - b)).toEqual(Array.from({ length: n }, (_, i) => i));
      for (const ch of c) expect(ch).toEqual([...ch].sort((a, b) => a - b));
    }
  });

  it('the coarse-then-fine round leaves the steps of a series alone (the user picks one), fine reruns of them count', () => {
    const step = (i: number) => ({ params: { mode: 'stiff' as const, value: 0.3 - i * 0.05, rMin: null, material: 'pla', coarse: true, sweep: i }, state: 'done', massG: 50 - i * 10, sf: 5 - i });
    const cards: { params: Parameters<typeof continueFrom>[0]; state: string; massG?: number; sf?: number | null }[] = [step(0), step(1), step(2)];
    expect(fineCandidates(cards, null)).toEqual([]);
    // a fine rerun picked from step 2 keeps its value and does not bring the other steps along
    const fine = { ...cards[2].params, sweep: undefined, coarse: undefined, fine: true, from: 2 };
    cards.push({ params: fine, state: 'done', massG: 30, sf: 3 });
    expect(fineCandidates(cards, null)).toEqual([]);
    expect(continueFrom(cards[2].params, 2).sweep).toBeUndefined();
    // an ordinary coarse proposal still gets its fine rerun
    cards.push({ params: { mode: 'stiff', value: 0.2, rMin: null, material: 'pla', coarse: true }, state: 'done', massG: 40, sf: 4 });
    expect(fineCandidates(cards, null)).toEqual([4]);
  });
});
