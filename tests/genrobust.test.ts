/**
 * Shapes that hold together: robust formulation (eroded physics, blueprint volume; Wang, Lazarov & Sigmund 2011),
 * the connectivity check of the optimised design and the analysis refusing a load on a loose piece.
 */
import { appendFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import Module from 'manifold-3d';
import { AnalysisError, runAnalysis, runTopology } from '../src/core/analysis';
import { connectorsModel, type Connector } from '../src/core/gen/connectors';
import { DEFAULT_MATERIALS } from '../src/core/materials';
import { mergeMeshes, refineMesh, type TriMesh, type Vec3 } from '../src/core/mesh';
import { exactDesign } from '../src/core/topo/geometry';
import { buildHierarchy, buildLevel, type Level } from '../src/core/fem';
import { buildHex8 } from '../src/core/hex8';
import { compliances, makeChain, optimizeTopology, robustPair, solidPieces, voxelSurface } from '../src/core/topo/optimize';
import { TAG_DESIGN, TAG_KEEP, TAG_VOID } from '../src/core/topo/pipeline';
import { defaultTopoSetup } from '../src/core/topo/setup';
import { transferRegion } from '../src/core/transfer';
import { beam, facesWithNormal } from './helpers';

/** cantilever nx × ny × nz (h = 1, E = 1): face x = 0 fixed, line load −y at x = nx, y = 0 (as tests/topopipeline) */
function cantilever(nx: number, ny: number, nz: number) {
  const K1 = buildHex8(0.3).K;
  const L0 = buildLevel(nx, ny, nz, 1, new Float64Array(nx * ny * nz).fill(1), K1, 1, true);
  const gx = nx + 1, gy = ny + 1;
  const f = new Float64Array(L0.nNodes * 3);
  for (let n = 0; n < L0.nNodes; n++) {
    const g = L0.nodeGrid[n], i = g % gx, j = Math.floor(g / gx) % gy;
    if (i === 0) L0.fixed.fill(1, n * 3, n * 3 + 3);
    if (i === nx && j === 0) f[n * 3 + 1] = -1;
  }
  const levels: Level[] = buildHierarchy(L0, K1, 1);
  return { levels, L0, f, grid: { nx, ny, nz, h: 1, origin: [0, 0, 0] as [number, number, number] } };
}

const PLA = DEFAULT_MATERIALS.find((m) => m.id === 'pla')!;
const LOG = process.env.GENROBUST_LOG;
const log = (s: string) => { if (LOG) appendFileSync(LOG, s + '\n'); };

describe('robust formulation', () => {
  it('gradients: compliance of the eroded design, volume of the blueprint (finite differences)', () => {
    const { levels, L0, f, grid } = cantilever(6, 3, 3);
    const n = L0.nEl;
    const tags = new Uint8Array(n).fill(TAG_DESIGN);
    tags[0] = TAG_KEEP; tags[n - 1] = TAG_VOID;
    const base = Float64Array.from(L0.elW!);
    const x = new Float64Array(n);
    for (let e = 0; e < n; e++) x[e] = 0.3 + 0.4 * ((e * 7919) % 13) / 13;
    const { chain, heaviside } = makeChain(grid, L0.elCell, tags, { filter: 'gauss', rMin: 2.5, projection: true, beta: 4 });
    const { physical, blueprint } = robustPair(chain, heaviside, 0.15);
    const us: (Float64Array | undefined)[] = [undefined];
    // the loop's order: physics on the eroded design and its pull-back, then the blueprint
    const s = compliances(levels, base, [f], physical(x), 3, us, 1e-12);
    const gc = new Float64Array(n), gv = new Float64Array(n);
    chain.backward(s.dc[0], gc);
    const rhoB = Float64Array.from(blueprint(x));
    chain.backward(new Float64Array(n).fill(1), gv);
    // eroded is thinner than the blueprint, the threshold is back at 0.5 afterwards
    const rhoE = physical(x);
    expect(heaviside!.eta).toBe(0.5);
    let sumE = 0, sumB = 0;
    for (let e = 0; e < n; e++) { sumE += rhoE[e]; sumB += rhoB[e]; }
    expect(sumE).toBeLessThan(sumB);
    const comp = (xx: Float64Array) => compliances(levels, base, [f], physical(xx), 3, us, 1e-12).c[0];
    const vol = (xx: Float64Array) => blueprint(xx).reduce((a, b) => a + b, 0);
    const step = 1e-6;
    let errC = 0, errV = 0, scC = 0, scV = 0;
    for (let e = 0; e < n; e++) {
      const xp = Float64Array.from(x), xm = Float64Array.from(x);
      xp[e] += step; xm[e] -= step;
      const fdC = (comp(xp) - comp(xm)) / (2 * step), fdV = (vol(xp) - vol(xm)) / (2 * step);
      errC = Math.max(errC, Math.abs(fdC - gc[e])); scC = Math.max(scC, Math.abs(fdC));
      errV = Math.max(errV, Math.abs(fdV - gv[e])); scV = Math.max(scV, Math.abs(fdV));
    }
    log(`fd: errC=${(errC / scC).toExponential(2)} errV=${(errV / scV).toExponential(2)}`);
    expect(errC / scC).toBeLessThan(1e-4);
    expect(errV / scV).toBeLessThan(1e-4);
  });

  it('cantilever: off by default in mode A; on, one piece with the volume met but less stiff', () => {
    const { levels, L0, f, grid } = cantilever(24, 12, 4);
    const inp = { levels, grid, forces: [f], elVol: new Float64Array(L0.nEl).fill(1), keepNodes: new Uint8Array(L0.nNodes), tags: new Uint8Array(L0.nEl).fill(TAG_DESIGN) };
    const r0 = optimizeTopology(inp, { volume: 0.3, maxIter: 120 });
    const r1 = optimizeTopology(inp, { volume: 0.3, maxIter: 120, robust: 0.05 });
    log(`cantilever: c0=${r0.compliance.toFixed(2)} c1=${r1.compliance.toFixed(2)} v0=${r0.volume.toFixed(3)} v1=${r1.volume.toFixed(3)} conn0=${r0.connected} conn1=${r1.connected} it=${r0.iterations}/${r1.iterations}`);
    expect(r0.method.robust).toBeUndefined();
    expect(r1.method.robust).toBe(0.05);
    expect(r0.connected).toBe(true);
    expect(r1.connected).toBe(true);
    expect(r0.islands).toBe(0);
    expect(Math.abs(r1.volume / 0.3 - 1)).toBeLessThan(0.01);
    // the reason it is off in mode A: the eroded view costs stiffness (measured 1.88× here, docs §2b)
    expect(r1.compliance).toBeGreaterThan(r0.compliance);
  }, 300_000);
});

describe('connectivity', () => {
  it('finds anchored pieces and loose islands', () => {
    // a 10 × 1 × 1 row: solid 0–2 (anchored at 0), void 3, solid 4–5 (loose), void 6, solid 7–9 (anchored at 9)
    const grid = { nx: 10, ny: 1, nz: 1 };
    const elCell = Int32Array.from({ length: 10 }, (_, i) => i);
    const rho = [1, 1, 0.6, 0.2, 0.9, 1, 0.1, 1, 1, 1];
    const tags = new Uint8Array(10).fill(TAG_DESIGN);
    const anchor = new Uint8Array(10);
    anchor[0] = 1; anchor[9] = 1;
    const p = solidPieces(grid, elCell, rho, tags, anchor);
    expect(p.anchored).toBe(2);
    expect([...p.island]).toEqual([0, 0, 0, 0, 1, 1, 0, 0, 0, 0]);
    expect(p.islandVolume).toBe(2);
    expect(p.solidVolume).toBe(6);
    // a bridge at 3 and 6 joins everything into one anchored piece
    const q = solidPieces(grid, elCell, rho.map((v, i) => (i === 3 || i === 6 ? 0.5 : v)), tags, anchor);
    expect(q.anchored).toBe(1);
    expect(q.islandVolume).toBe(0);
    // keep-free cells never count, keep cells always
    tags[3] = TAG_KEEP; tags[6] = TAG_KEEP; tags[5] = TAG_VOID;
    const k = solidPieces(grid, elCell, rho, tags, anchor);
    expect(k.anchored).toBe(2);
    expect(k.islandVolume).toBe(0);
  });

  it('the analysis refuses a load on a piece no support holds', () => {
    const a = beam(30, 10, 10);
    const b = beam(30, 10, 10);
    const bOff: TriMesh = { positions: Float64Array.from(b.positions, (v, i) => (i % 3 === 0 ? v + 50 : v)), indices: b.indices.slice() };
    const mesh = mergeMeshes([a, bOff]);
    const nA = a.indices.length / 3;
    const fixed = facesWithNormal(mesh, 0, -1).filter((t) => t < nA);
    const loadB = facesWithNormal(mesh, 0, 1).filter((t) => t >= nA);
    const loadA = facesWithNormal(mesh, 0, 1).filter((t) => t < nA);
    expect(() => runAnalysis({ mesh, material: PLA, selfWeight: false, voxelSize: 2, fixed, loads: [{ triangles: loadB, kg: 1, dir: [0, 0, -1] }] }, () => {}))
      .toThrow(AnalysisError);
    try {
      runAnalysis({ mesh, material: PLA, selfWeight: false, voxelSize: 2, fixed, loads: [{ triangles: loadB, kg: 1, dir: [0, 0, -1] }] }, () => {});
    } catch (e) { expect((e as AnalysisError).code).toBe('loadDisconnected'); }
    // the load on the held piece: a result, the loose piece reported
    const ok = runAnalysis({ mesh, material: PLA, selfWeight: false, voxelSize: 2, fixed, loads: [{ triangles: loadA, kg: 1, dir: [0, 0, -1] }] }, () => {});
    expect(Number.isFinite(ok.safetyFactor)).toBe(true);
    expect(ok.warnings).toContain('floatingRemoved');
  }, 120_000);
});

describe('design from nothing, "as light as possible"', () => {
  const eye = (x: number, z: number): Connector => ({ kind: 'eye', center: [x, 0, z], rot: [0, 0, 0], radius: 8, bore: 4, length: 10 });
  function boreTris(m: TriMesh, cx: number, cz: number, r: number): number[] {
    const out: number[] = [];
    for (let t = 0; t < m.indices.length / 3; t++) {
      let x = 0, z = 0, y = 0;
      for (let k = 0; k < 3; k++) { const v = m.indices[t * 3 + k]; x += m.positions[v * 3] / 3; y += m.positions[v * 3 + 1] / 3; z += m.positions[v * 3 + 2] / 3; }
      if (Math.abs(Math.hypot(x - cx, z - cz) - r) < 0.1 && Math.abs(y) < 5 - 1e-6) out.push(t);
    }
    return out;
  }

  it('is one piece, and its check holds the target (the run without the robust formulation fell apart)', async () => {
    const M = await Module();
    M.setup();
    const mesh = refineMesh(connectorsModel([eye(0, 20), eye(0, -20), eye(70, 0)])!, 2);
    const sups = [{ triangles: boreTris(mesh, 0, 20, 4), type: 'pin' as const }, { triangles: boreTris(mesh, 0, -20, 4), type: 'pin' as const }];
    const loads = [{ triangles: boreTris(mesh, 70, 0, 4), kg: 5, dir: [0, 0, -1] as Vec3, kind: 'bearing' as const }];
    const s = defaultTopoSetup(0.1);
    s.mode = 'light'; s.sfTarget = 2;
    s.space = { kind: 'box', offset: 15 }; s.keep = { ...s.keep, part: true }; s.avoid = { ...s.avoid, clear: 10 };
    const r = runTopology({ mesh, material: PLA, selfWeight: false, supports: sups, loads, targetVoxels: 25000 },
      { volume: 0.1, maxIter: 150, setup: s, mode: 'light', sfTarget: 2 }, () => {});
    expect(r.connected).toBe(true);
    expect(r.islands).toBe(0);
    const keep = voxelSurface(r.grid, r.elCell, Float32Array.from(r.tags, (x) => (x === TAG_KEEP ? 1 : 0)), 0.5, 0);
    const voids = voxelSurface(r.grid, r.elCell, Float32Array.from(r.tags, (x) => (x === TAG_VOID ? 1 : 0)), 0.5, 0);
    const ex = exactDesign(M, r.surface, mesh, keep, { shapes: [], bodies: [] }, r.grid.h, { wholeOriginal: true, voids });
    expect(ex.status).toBe('exact');
    const man = new M.Manifold(new M.Mesh({ numProp: 3, vertProperties: Float32Array.from(ex.surface.positions), triVerts: Uint32Array.from(ex.surface.indices) }));
    const parts = man.decompose();
    expect(parts.length).toBe(1);
    const dm = refineMesh({ positions: Float64Array.from(ex.surface.positions), indices: ex.surface.indices.slice() }, 2);
    const tol = 0.05 * r.voxelSize;
    const a = runAnalysis({ mesh: dm, material: PLA, selfWeight: false, voxelSize: r.voxelSize / 2,
      supports: sups.map((x) => ({ triangles: transferRegion(mesh, x.triangles, dm, tol), type: 'pin' as const })),
      loads: [{ ...loads[0], triangles: transferRegion(mesh, loads[0].triangles, dm, tol) }] }, () => {});
    log(`light: it=${r.iterations} vsolid=${r.volumeSolid.toFixed(3)} sfModel=${r.sfModel?.toFixed(2)} check SF=${a.safetyFactor.toFixed(2)} mass=${a.massG.toFixed(1)} g warnings=${a.warnings}`);
    expect(a.warnings).not.toContain('floatingRemoved');
    expect(a.safetyFactor).toBeGreaterThan(2 * 0.9);
  }, 900_000);
});
