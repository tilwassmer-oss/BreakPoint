/**
 * Generative design from nothing: connectors (bolt eyes, pads) as the only geometry, a box design space around them,
 * the connectors kept solid and the bores and mating faces kept free.
 */
import { appendFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import Module from 'manifold-3d';
import { runAnalysis, runTopology } from '../src/core/analysis';
import { exactDesign } from '../src/core/topo/geometry';
import { voxelSurface } from '../src/core/topo/optimize';
import { transferRegion } from '../src/core/transfer';
import { connectorMesh, connectorsModel, connectorVolume, migrateConnectors, overlappingConnectors, type Connector } from '../src/core/gen/connectors';
import { DEFAULT_MATERIALS } from '../src/core/materials';
import { checkMesh, cylinderFit, meshVolume, refineMesh, trianglesArea, type TriMesh, type Vec3 } from '../src/core/mesh';
import { TAG_KEEP, TAG_VOID } from '../src/core/topo/pipeline';
import { defaultTopoSetup, migrateTopoSetup, type TopoSetup } from '../src/core/topo/setup';

const PLA = DEFAULT_MATERIALS.find((m) => m.id === 'pla')!;
const LOG = process.env.GENSCRATCH_LOG;

const eyeA: Connector = { kind: 'eye', center: [0, 0, 0], rot: [0, 0, 0], radius: 8, bore: 4, length: 10 };
const eyeB: Connector = { kind: 'eye', center: [60, 0, 0], rot: [0, 0, 0], radius: 8, bore: 4, length: 10 };
/** wall side: two eyes at z = ±16 (pins), the load eye B at x = 60 */
const wallA: Connector = { ...eyeA, center: [0, 0, 16] }, wallC: Connector = { ...eyeA, center: [0, 0, -16] };
const BORES: [number, number][] = [[0, 16], [0, -16], [60, 0]];

/** triangles of the bore wall of an eye at (cx, ·, cz) with its axis along y */
function boreTris(m: TriMesh, cx: number, cz: number, r: number): number[] {
  const out: number[] = [];
  for (let t = 0; t < m.indices.length / 3; t++) {
    let x = 0, z = 0, y = 0;
    for (let k = 0; k < 3; k++) { const v = m.indices[t * 3 + k]; x += m.positions[v * 3] / 3; y += m.positions[v * 3 + 1] / 3; z += m.positions[v * 3 + 2] / 3; }
    const d = Math.hypot(x - cx, z - cz);
    if (Math.abs(d - r * Math.cos(Math.PI / 48)) < 0.05 && Math.abs(y) < 5 - 1e-6) out.push(t);
  }
  return out;
}

function scratchSetup(clear: number | null): TopoSetup {
  const s = defaultTopoSetup(0.25);
  s.space = { kind: 'box', offset: 0, min: [-12, -5, -28], max: [72, 5, 28] };
  s.keep = { ...s.keep, part: true };
  s.avoid = { ...s.avoid, clear };
  return s;
}

describe('connectors', () => {
  it('are closed meshes with the analytic volume', () => {
    const list: Connector[] = [
      eyeA,
      { kind: 'eye', center: [5, 5, 5], rot: [0.3, 0.2, 1], radius: 6, bore: 0, length: 4 },
      { kind: 'pad', center: [-3, 2, 1], rot: [0, 0.7, 0], size: [20, 4, 10] },
    ];
    for (const c of list) {
      const m = connectorMesh(c);
      const ch = checkMesh(m);
      expect(ch.boundaryEdges).toBe(0);
      const v = meshVolume(m), ref = connectorVolume(c)!;
      // 48-gon: area ratio sin(2π/48)/(2π/48) = 0.99715
      expect(v).toBeGreaterThan(0);
      expect(Math.abs(v / ref - 1)).toBeLessThan(0.004);
    }
  });

  it('reports overlaps and survive a project round trip', () => {
    expect(overlappingConnectors([eyeA, eyeB])).toEqual([]);
    expect(overlappingConnectors([eyeA, { ...eyeB, center: [10, 0, 0] }])).toEqual([[0, 1]]);
    const back = migrateConnectors(JSON.parse(JSON.stringify([eyeA, { kind: 'pad', center: [1, 2, 3], rot: [0, 0, 0], size: [1, 2, 3] }, { kind: 'eye', radius: -1 }])));
    expect(back).toHaveLength(2);
    expect(back[0]).toEqual(eyeA);
  });

  it('box bounds and clearance survive the set-up migration', () => {
    const s = migrateTopoSetup(JSON.parse(JSON.stringify(scratchSetup(10))));
    expect(s.space).toEqual({ kind: 'box', offset: 0, min: [-12, -5, -28], max: [72, 5, 28] });
    expect(s.keep.part).toBe(true);
    expect(s.avoid.clear).toBe(10);
  });
});

describe('design from nothing: bracket of three bolt eyes', () => {
  const mesh = connectorsModel([wallA, wallC, eyeB])!;
  const pinA = boreTris(mesh, 0, 16, 4), pinC = boreTris(mesh, 0, -16, 4), load = boreTris(mesh, 60, 0, 4);
  const inp = {
    mesh, material: PLA, voxelSize: 1.5, selfWeight: false,
    supports: [{ triangles: pinA, type: 'pin' as const }, { triangles: pinC, type: 'pin' as const }],
    loads: [{ triangles: load, kg: 10, dir: [0, 0, -1] as Vec3, kind: 'bearing' as const }],
  };
  const run = (clear: number | null) => runTopology(inp, { volume: 0.25, maxIter: 80, setup: scratchSetup(clear) }, () => {});

  it('connects the eyes, keeps them solid and their bores free', () => {
    expect(pinA.length).toBeGreaterThan(40);
    expect(pinC.length).toBeGreaterThan(40);
    expect(load.length).toBeGreaterThan(40);
    const r = run(10);
    const { nx, ny, h, origin } = r.grid;
    const centre = (c: number): Vec3 => [origin[0] + ((c % nx) + 0.5) * h, origin[1] + ((Math.floor(c / nx) % ny) + 0.5) * h, origin[2] + (Math.floor(c / (nx * ny)) + 0.5) * h];
    let inBore = 0, boreVoid = 0, keep = 0;
    const cellEl = new Map<number, number>();
    r.elCell.forEach((c, e) => {
      cellEl.set(c, e);
      const p = centre(c);
      const inside = BORES.some(([cx, cz]) => Math.hypot(p[0] - cx, p[2] - cz) < 4 - h * 0.75 && Math.abs(p[1]) < 5);
      if (inside) { inBore++; if (r.tags[e] === TAG_VOID && r.rho[e] === 0) boreVoid++; }
      if (r.tags[e] === TAG_KEEP) { keep++; expect(r.rho[e]).toBe(1); }
    });
    expect(inBore).toBeGreaterThan(50);
    expect(boreVoid).toBe(inBore);
    // the eyes' material (3 × π(8² − 4²)·10 mm³) is kept
    const eyeVol = 3 * Math.PI * (64 - 16) * 10;
    expect(keep * h ** 3 / eyeVol).toBeGreaterThan(0.85);
    // load path: solid elements (ρ > 0.5) connect the two eyes
    const solid = (e: number) => r.rho[e] > 0.5;
    const start = r.elCell.findIndex((c, e) => solid(e) && Math.hypot(centre(c)[0], centre(c)[2] - 16) < 7.5 && Math.hypot(centre(c)[0], centre(c)[2] - 16) > 4.5);
    const seen = new Uint8Array(r.elCell.length);
    const q = [start];
    seen[start] = 1;
    let reached = false;
    while (q.length) {
      const e = q.pop()!;
      const c = r.elCell[e];
      if (Math.hypot(centre(c)[0] - 60, centre(c)[2]) < 7.5) reached = true;
      const i = c % nx, j = Math.floor(c / nx) % ny, k = Math.floor(c / (nx * ny));
      for (const [a, b, d] of [[i - 1, j, k], [i + 1, j, k], [i, j - 1, k], [i, j + 1, k], [i, j, k - 1], [i, j, k + 1]]) {
        const f = cellEl.get(a + nx * (b + ny * d));
        if (f !== undefined && !seen[f] && solid(f)) { seen[f] = 1; q.push(f); }
      }
    }
    expect(reached).toBe(true);
    expect(Math.abs(r.volume - 0.25)).toBeLessThan(0.01);
    expect(r.hints).not.toContain('avoidHitsBc');
    if (LOG) appendFileSync(LOG, `clear10: C=${r.compliance.toFixed(4)} it=${r.iterations} vol=${r.volume.toFixed(3)} keep=${(keep * h ** 3 / eyeVol).toFixed(3)} bore=${boreVoid}/${inBore} massG=${r.massG.toFixed(1)} domainG=${r.domainMassG.toFixed(1)} el=${r.elCell.length} s=${r.seconds.toFixed(1)}\n`);
  }, 300_000);

  it('keeps the bores free along their whole axis (space longer than the eyes)', () => {
    const st = scratchSetup(10);
    st.space = { kind: 'box', offset: 0, min: [-12, -15, -28], max: [72, 15, 28] };
    const r = runTopology({ ...inp, voxelSize: 2 }, { volume: 0.25, maxIter: 30, setup: st }, () => {});
    const { nx, ny, h, origin } = r.grid;
    let onAxis = 0, outside = 0, free = 0;
    r.elCell.forEach((c, e) => {
      const p = [origin[0] + ((c % nx) + 0.5) * h, origin[1] + ((Math.floor(c / nx) % ny) + 0.5) * h, origin[2] + (Math.floor(c / (nx * ny)) + 0.5) * h];
      if (!BORES.some(([cx, cz]) => Math.hypot(p[0] - cx, p[2] - cz) < 4 - h * 0.75)) return;
      onAxis++;
      if (Math.abs(p[1]) > 5) outside++;
      if (r.tags[e] === TAG_VOID && r.rho[e] === 0) free++;
    });
    expect(outside).toBeGreaterThan(100);
    expect(free).toBe(onAxis);
    if (LOG) appendFileSync(LOG, `axis: free=${free}/${onAxis} beyondEyes=${outside}\n`);
  }, 300_000);

  it('without the free space, material grows into the bores', () => {
    const r = run(null);
    const { nx, ny, h, origin } = r.grid;
    let filled = 0;
    r.elCell.forEach((c, e) => {
      const p = [origin[0] + ((c % nx) + 0.5) * h, origin[1] + ((Math.floor(c / nx) % ny) + 0.5) * h, origin[2] + (Math.floor(c / (nx * ny)) + 0.5) * h];
      if (BORES.some(([cx, cz]) => Math.hypot(p[0] - cx, p[2] - cz) < 4 - h * 0.75) && r.rho[e] > 0.5) filled++;
    });
    expect(filled).toBeGreaterThan(10);
    if (LOG) appendFileSync(LOG, `clearNone: C=${r.compliance.toFixed(4)} it=${r.iterations} boreFilled=${filled} s=${r.seconds.toFixed(1)}\n`);
  }, 300_000);
});

describe('design from nothing: the shape checked like any part', () => {
  it('keeps the connectors exact, carries the pins and the load over and gets a safety factor', async () => {
    const M = await Module();
    M.setup();
    const mesh = refineMesh(connectorsModel([wallA, wallC, eyeB])!, 2);
    const sel = (cx: number, cz: number) => boreTris(mesh, cx, cz, 4);
    const sups = [{ triangles: sel(0, 16), type: 'pin' as const }, { triangles: sel(0, -16), type: 'pin' as const }];
    const load = { triangles: sel(60, 0), kg: 5, dir: [0, 0, -1] as Vec3, kind: 'bearing' as const };
    expect(sups.every((x) => x.triangles.length > 40)).toBe(true);
    const r = runTopology({ mesh, material: PLA, selfWeight: false, supports: sups, loads: [load], voxelSize: 2 },
      { volume: 0.25, maxIter: 60, setup: scratchSetup(10) }, () => {});
    const keep = voxelSurface(r.grid, r.elCell, Float32Array.from(r.tags, (x) => (x === TAG_KEEP ? 1 : 0)), 0.5, 0);
    const voids = voxelSurface(r.grid, r.elCell, Float32Array.from(r.tags, (x) => (x === TAG_VOID ? 1 : 0)), 0.5, 0);
    const ex = exactDesign(M, r.surface, mesh, keep, { shapes: [], bodies: [] }, r.grid.h, { wholeOriginal: true, voids });
    expect(ex.status).toBe('exact');
    const dm = refineMesh({ positions: Float64Array.from(ex.surface.positions), indices: ex.surface.indices.slice() }, 2);
    // the same tolerance as the app (exact connectors): only the bore walls come over, they are cylinders again
    const tol = 0.05 * r.voxelSize;
    const ts = sups.map((x) => transferRegion(mesh, x.triangles, dm, tol));
    const tl = transferRegion(mesh, load.triangles, dm, tol);
    for (const [k, tris] of [...ts, tl].entries()) {
      const fit = cylinderFit(dm, tris)!;
      expect(fit).not.toBeNull();
      expect(Math.abs(fit.radius - 4)).toBeLessThan(0.05);
      // the whole bore wall (area 2π·4·10 = 251 mm²) and nothing else
      const src = [...sups.map((x) => x.triangles), load.triangles][k];
      expect(trianglesArea(dm, tris) / trianglesArea(mesh, src)).toBeGreaterThan(0.97);
      expect(trianglesArea(dm, tris) / trianglesArea(mesh, src)).toBeLessThan(1.01);
    }
    const a = runAnalysis({ mesh: dm, material: PLA, selfWeight: false, voxelSize: r.voxelSize / 2,
      supports: ts.map((triangles) => ({ triangles, type: 'pin' as const })), loads: [{ ...load, triangles: tl }] }, () => {});
    expect(Number.isFinite(a.safetyFactor)).toBe(true);
    expect(a.safetyFactor).toBeGreaterThan(0);
    // the shape weighs about the share of the design space plus the connectors
    if (LOG) appendFileSync(LOG, `check: SF=${a.safetyFactor.toFixed(2)} maxStress=${a.maxStress.toFixed(2)} disp=${a.maxDisplacement.toFixed(4)} massG=${a.massG.toFixed(1)} optMass=${(r.domainMassG * r.volumeSolid).toFixed(1)} areaRatio=${[...ts, tl].map((t, k) => (trianglesArea(dm, t) / trianglesArea(mesh, [...sups.map((x) => x.triangles), load.triangles][k])).toFixed(3))} warnings=${a.warnings}\n`);
  }, 600_000);
});
