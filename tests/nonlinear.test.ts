import { describe, expect, it } from 'vitest';
import { runAnalysis } from '../src/core/analysis';
import { DEFAULT_LIMITS } from '../src/core/evaluate';
import { DEFAULT_MATERIALS, flowCurve, type Material } from '../src/core/materials';
import { evaluateScenario, nonlinearStepData, scaleResult } from '../src/core/whatif';
import { selectTriangles } from '../src/core/mesh';
import { beam, boxWithHoleY, facesWithNormal, gridBox, relErr } from './helpers';
import { BED_PRESETS } from '../src/core/supports';

const S235 = DEFAULT_MATERIALS.find((m) => m.id === 's235')!;
const G = 9.81;

describe('flow curve', () => {
  it('metals: yield = strength, Rm and elongation from the table', () => {
    const f = flowCurve(S235);
    expect(f.yield).toBe(235);
    expect(f.ultimate).toBe(360);
    expect(f.epsF).toBeCloseTo(0.26 - 360 / S235.E, 9);
    expect(f.epsU).toBeLessThanOrEqual(f.epsF);
  });
  it('plastics: strength is the tensile strength, yield below it', () => {
    const pla = DEFAULT_MATERIALS.find((m) => m.id === 'pla')!;
    const f = flowCurve(pla);
    expect(f.ultimate).toBe(pla.strength);
    expect(f.yield).toBeLessThan(f.ultimate);
  });
});

describe('non-linear analysis', () => {
  it('bar in tension fails at Rm·A (plastic)', () => {
    const m = beam(40, 6, 6);
    const r = runAnalysis({
      mesh: m, material: S235, voxelSize: 1, selfWeight: false,
      fixed: facesWithNormal(m, 0, -1), loads: [{ triangles: facesWithNormal(m, 0, 1), kg: 100, dir: [1, 0, 0] }],
      nonlinear: { plastic: true, geometric: false },
    });
    const nl = r.data.nonlinear!;
    expect(nl.failFactor).not.toBeNull();
    // Rm·A = 360 · 36 N
    expect(relErr(nl.failFactor! * 100 * G, 360 * 36)).toBeLessThan(0.04);
    // far beyond the linear (elastic, characteristic) limit 235·36
    expect(nl.failFactor! / nl.linearFactor).toBeGreaterThan(1.4);
    expect(nl.curve.length).toBeGreaterThan(2);
    for (let i = 1; i < nl.curve.length; i++) expect(nl.curve[i].factor).toBeGreaterThan(nl.curve[i - 1].factor);
    expect(nl.steps.at(-1)!.nodes.peeq.some((p) => p > 0.002)).toBe(true);
    // the failure load lies in the bracket, which is at most 2 % wide (no mode given: accurate bracketing)
    const [lo, hi] = nl.bracket!;
    expect(lo).toBeLessThanOrEqual(nl.failFactor!);
    expect(hi).toBeGreaterThanOrEqual(nl.failFactor!);
    expect(hi - lo).toBeLessThanOrEqual(0.02 * hi + 1e-12);
  }, 120000);

  it('cantilever forms a plastic hinge near Mp/L (perfectly plastic)', () => {
    const m = beam(40, 6, 6);
    const pp: Material = { ...S235, ultimate: 235, elongation: 50 };
    const r = runAnalysis({
      mesh: m, material: pp, voxelSize: 1, selfWeight: false,
      fixed: facesWithNormal(m, 0, -1), loads: [{ triangles: facesWithNormal(m, 0, 1), kg: 10, dir: [0, 0, -1] }],
      nonlinear: { plastic: true, geometric: false },
    });
    const nl = r.data.nonlinear!;
    const Pp = (235 * 6 * 36) / 4 / 40; // Mp / L
    const P = nl.failFactor! * 10 * G;
    expect(P).toBeGreaterThan(0.95 * Pp);
    expect(P).toBeLessThan(1.2 * Pp);
  }, 120000);

  it('elastica: large deflection of a slender cantilever (geometric)', () => {
    const L = 60, b = 2;
    const m = beam(L, b, b);
    const el: Material = { ...S235, strength: 1e5 };
    const EI = (S235.E * b ** 4) / 12;
    const r = runAnalysis({
      mesh: m, material: el, voxelSize: 1, selfWeight: false,
      fixed: facesWithNormal(m, 0, -1), loads: [{ triangles: facesWithNormal(m, 0, 1), kg: EI / L ** 2 / G, dir: [0, 0, -1] }],
      nonlinear: { plastic: false, geometric: true, upTo: 1 },
    });
    const nl = r.data.nonlinear!;
    const st = nl.steps.at(-1)!;
    expect(st.factor).toBeCloseTo(1, 6);
    let w = 0;
    for (let i = 0; i < st.nodes.u.length; i += 3) w = Math.min(w, st.nodes.u[i + 2]);
    // PL²/EI = 1: tip deflection 0.302 L (linear theory: L/3); the coarse mesh is slightly stiff
    expect(relErr(-w, 0.302 * L)).toBeLessThan(0.06);
    expect(-w).toBeLessThan(0.99 * (L / 3));
  }, 240000);

  it('plate with a hole: averaged first crack, then cracking up to the load drop (PLA)', () => {
    // 24 × 2 × 12 mm, hole Ø 4 mm in the middle, pulled along x; h = 0.5 mm (averaging length 1 mm = 2 voxels)
    const m = boxWithHoleY(24, 2, 12, 12, 6, 2);
    const pla = DEFAULT_MATERIALS.find((x) => x.id === 'pla')!;
    const run = (nonlinear: { length?: number; toLoadDrop?: boolean }) => runAnalysis({
      mesh: m, material: pla, voxelSize: 0.5, selfWeight: false,
      fixed: facesWithNormal(m, 0, -1), loads: [{ triangles: facesWithNormal(m, 0, 1), kg: 100, dir: [1, 0, 0] }],
      nonlinear: { plastic: true, geometric: false, ...nonlinear },
    }).data.nonlinear!;
    // earlier behaviour: one node, the first crack is the failure
    const local = run({ length: 0, toLoadDrop: false });
    expect(local.crack).toBeNull();
    expect(local.failure).toBe('fracture');
    // default: averaged over 1 mm, go on after the first crack
    const nl = run({});
    expect(nl.crack).not.toBeNull();
    expect(nl.crack!.kind).toBe('fracture');
    // the peak at the hole edge is no longer decisive on its own: the averaged first crack comes clearly later
    expect(nl.crack!.factor).toBeGreaterThan(1.15 * local.failFactor!);
    // the part breaks at or after the first crack, never before; bracketed to 2 %
    expect(nl.failure).toBe('fracture');
    expect(nl.failFactor!).toBeGreaterThanOrEqual(nl.crack!.factor);
    const [lo, hi] = nl.bracket!;
    expect(hi - lo).toBeLessThanOrEqual(0.02 * hi + 1e-12);
    // the load stays below the strength of the gross section (Rm · 12 · 2)
    expect(nl.failFactor! * 100 * G).toBeLessThan(flowCurve(pla).ultimate * 24);
    // the curve only holds equilibria: increasing load
    for (let i = 1; i < nl.curve.length; i++) expect(nl.curve[i].factor).toBeGreaterThan(nl.curve[i - 1].factor);
  }, 300000);

  it('load through a counterpart: contact solved in the run matches the linear spread in the elastic range', () => {
    const m = beam(24, 4, 4);
    const pla = DEFAULT_MATERIALS.find((x) => x.id === 'pla')!;
    const top = selectTriangles(m, (x, _y, z, n) => n[2] > 0.9 && z > 3.9 && x > 14);
    const tipDisp = (via: { E: number; nu: number }, dz: number, contact: boolean) => {
      const nl = runAnalysis({
        mesh: m, material: pla, voxelSize: 1, selfWeight: false,
        fixed: facesWithNormal(m, 0, -1), loads: [{ triangles: top, kg: 0.5, dir: [0, 0, dz], via }],
        nonlinear: { plastic: true, geometric: false, contact, upTo: 2 },
      }).data.nonlinear!;
      // load factor 2 reached in the elastic range
      expect(nl.failFactor).toBeNull();
      expect(nl.curve.at(-1)!.factor).toBeCloseTo(2, 9);
      const u = nl.steps.at(-1)!.nodes.u;
      let mx = 0;
      for (let i = 2; i < u.length; i += 3) mx = Math.max(mx, Math.abs(u[i]));
      return mx;
    };
    const plastic = { E: 2500, nu: 0.35 }, steel = { E: 210000, nu: 0.3 };
    // pulling counterpart: stays attached, the same linear problem
    expect(relErr(tipDisp(steel, 1, true), tipDisp(steel, 1, false))).toBeLessThan(1e-3);
    // pressing soft counterpart: every node touches, the same as the linear spread
    expect(relErr(tipDisp(plastic, -1, true), tipDisp(plastic, -1, false))).toBeLessThan(1e-2);
    // pressing stiff counterpart: nodes lift off; the touching set is solved again in the run (close to the linear one)
    expect(relErr(tipDisp(steel, -1, true), tipDisp(steel, -1, false))).toBeLessThan(0.1);
  }, 300000);

  describe('evaluation', () => {
    const m = beam(20, 4, 4);
    const r = runAnalysis({
      mesh: m, material: S235, voxelSize: 1, selfWeight: false,
      fixed: facesWithNormal(m, 0, -1), loads: [{ triangles: facesWithNormal(m, 0, 1), kg: 100, dir: [1, 0, 0] }],
      nonlinear: { plastic: true, geometric: false },
    });
    const nl = r.data.nonlinear!;
    const sc = { material: S235, limits: DEFAULT_LIMITS, caseIndex: 0, factor: 1 };

    it('uses the failure load of the non-linear run', () => {
      const ev = evaluateScenario(r.data, sc);
      expect(ev.basis).toBe('nonlinear');
      expect(ev.expectedFactor).toBeCloseTo(nl.failFactor!, 9);
      expect(ev.holdsFactor).toBeCloseTo(nl.failFactor! * S235.reduction, 9);
      expect(ev.safetyFactor).toBeCloseTo(nl.failFactor! * S235.reduction, 9);
      expect(ev.holdsKg).toBeCloseTo(nl.failFactor! * S235.reduction * 100, 6);
      const ev2 = evaluateScenario(r.data, { ...sc, factor: 2 });
      expect(ev2.safetyFactor).toBeCloseTo(ev.safetyFactor / 2, 9);
    });

    it('falls back to the linear evaluation for another material', () => {
      const other = { ...sc, material: DEFAULT_MATERIALS.find((x) => x.id === 's355')! };
      expect(evaluateScenario(r.data, other).basis).toBe('linear');
      // the material comparison stays linear for every row, the computed material included
      const lin = evaluateScenario(r.data, { ...sc, linearOnly: true });
      expect(lin.basis).toBe('linear');
      expect(lin.holdsFactor).toBeCloseTo(lin.linearHoldsFactor!, 12);
    });

    it('scaling the load keeps the failure load in kg', () => {
      const s = scaleResult(r.data, [2]);
      expect(s.nonlinear!.failFactor).toBeCloseTo(nl.failFactor! / 2, 12);
      const ev = evaluateScenario(s, sc);
      expect(ev.holdsKg).toBeCloseTo(nl.failFactor! * S235.reduction * 100, 6);
    });

    it('step view shows the step fields', () => {
      const k = nl.steps.length - 1;
      const d = nonlinearStepData(r.data, k);
      expect(d.nodes.cases[0].sL).toBe(nl.steps[k].nodes.s);
      expect(d.base.cases[0].totalKg).toBeCloseTo(100 * nl.steps[k].factor, 9);
      const ev = evaluateScenario(d, { material: S235, limits: DEFAULT_LIMITS, caseIndex: 0, factor: 1 });
      expect(ev.maxStress).toBeGreaterThan(235);
    });
  });

  it('Bambu PLA Basic: ISO 178 bending test of the data sheet (76 ± 5 MPa) is reproduced', () => {
    // bar 80 x 10 x 4 printed flat, span 64 mm. Midspan held (slope zero by symmetry), the support reactions enter
    // through steel counterparts (unilateral, hinged): line supports would clamp the bar
    const pla = DEFAULT_MATERIALS.find((m) => m.id === 'pla-tough')!;
    const m = gridBox(80, 10, 4, 0.25);
    const strip = (x0: number, top: boolean) =>
      selectTriangles(m, (x, _y, z, n) => (top ? n[2] > 0.99 && z > 3.99 : n[2] < -0.99 && z < 0.01) && Math.abs(x - x0) <= 0.1);
    const r = runAnalysis({
      mesh: m, material: pla, voxelSize: 1, selfWeight: false, refine: false, buckling: false,
      supports: [{ type: 'fixed', triangles: strip(40, true) }],
      loads: [8, 72].map((x) => ({ triangles: strip(x, false), kg: 5, dir: [0, 0, 1] as [number, number, number], via: BED_PRESETS.steel })),
      nonlinear: { plastic: true, geometric: false },
    });
    const nl = r.data.nonlinear!;
    // apparent flexural strength 3 F L / (2 b h²)
    const sigmaF = (nl.failFactor! * 10 * G * 3 * 64) / (2 * 10 * 16);
    expect(sigmaF).toBeGreaterThan(71);
    expect(sigmaF).toBeLessThan(81);
    // breaks at midspan on the tension side
    expect(Math.abs(nl.failPoint![0] - 40)).toBeLessThan(4);
    expect(nl.failPoint![2]).toBeLessThan(1);
  }, 240000);
});
