import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { CLEVIS, clevisAvoid, clevisBc, clevisConnectors } from '../src/app/examples';
import { runAnalysis } from '../src/core/analysis';
import { connectorsModel, overlappingConnectors } from '../src/core/gen/connectors';
import { DEFAULT_MATERIALS } from '../src/core/materials';
import { checkMesh, fromSoup, meshBBox, meshVolume, refineMesh, trianglesArea } from '../src/core/mesh';
import { parseSTL } from '../src/core/stl';
import { insideShape } from '../src/core/topo/setup';
import { appendFileSync } from 'node:fs';

const buf = readFileSync(new URL('../public/examples/clevis.stl', import.meta.url));
const raw = fromSoup(parseSTL(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength)));
// as the app does after import: edges ≤ size / 60
const mesh = refineMesh(raw, 100 / 60);
const lobe = Math.PI * (10 ** 2 - CLEVIS.screwR ** 2);
const bore = 2 * Math.PI * CLEVIS.pinR * (CLEVIS.lugX[1] - CLEVIS.lugX[0]);

describe('example: clevis bracket', () => {
  it('is one closed piece of the expected size', () => {
    expect(checkMesh(raw)).toEqual({ boundaryEdges: 0, components: 1 });
    const b = meshBBox(mesh);
    expect(b.min).toEqual([-50, -12, 0]);
    expect(b.max[2]).toBeCloseTo(39, 3);
    expect(meshVolume(mesh)).toBeGreaterThan(20000);
    expect(meshVolume(mesh)).toBeLessThan(20700);
  });

  it('supports and loads pick the lobe undersides and the pin bores', () => {
    const bc = clevisBc(mesh);
    for (const s of bc.supports) expect(trianglesArea(mesh, s.triangles) / lobe).toBeCloseTo(1, 1);
    // the upper half of each bore (the faceted bore with 64 segments is a little smaller than the circle)
    for (const l of bc.loads) expect(trianglesArea(mesh, l.triangles) / (bore / 2)).toBeGreaterThan(0.9);
    for (const l of bc.loads) expect(trianglesArea(mesh, l.triangles) / (bore / 2)).toBeLessThan(1.03);
  });

  it('holds 2 × 10 kg in PLA with a plausible safety factor', () => {
    const bc = clevisBc(mesh);
    const pla = DEFAULT_MATERIALS.find((m) => m.id === 'pla')!;
    const r = runAnalysis({
      mesh, material: pla, mode: 'fast', selfWeight: false,
      supports: bc.supports.map((s) => ({ type: s.type, triangles: s.triangles })),
      loads: bc.loads.map((l) => ({ triangles: l.triangles, kg: l.kg, dir: [0, 0, 1], kind: 'force' as const })),
    });
    if (process.env.TOUT) appendFileSync(process.env.TOUT, `clevis fast SF ${r.safetyFactor}\n`);
    expect(r.safetyFactor).toBeGreaterThan(1);
    expect(r.safetyFactor).toBeLessThan(20);
  }, 120_000);

  it('generative design: connectors do not overlap, the keep-free space leaves them alone', () => {
    const list = clevisConnectors();
    expect(overlappingConnectors(list)).toEqual([]);
    const m = connectorsModel(list)!;
    expect(checkMesh(m).boundaryEdges).toBe(0);
    const b = meshBBox(m);
    expect(b.min[2]).toBeCloseTo(0, 6);
    // the connectors sit where the part has its screw holes and pin bores
    const bc = clevisBc(m);
    for (const s of bc.supports) expect(trianglesArea(m, s.triangles) / lobe).toBeGreaterThan(0.98);
    for (const l of bc.loads) expect(trianglesArea(m, l.triangles) / (bore / 2)).toBeGreaterThan(0.9);
    // no connector vertex lies inside a keep-free shape
    const av = clevisAvoid();
    const p = m.positions;
    let inside = 0;
    for (let i = 0; i < p.length; i += 3) if (av.some((sh) => insideShape(sh, [p[i], p[i + 1], p[i + 2]]))) inside++;
    expect(inside).toBe(0);
    // the screw access is above the screw axes
    expect(av.filter((s) => s.kind === 'cyl').map((s) => [s.center[0], s.center[1]])).toEqual([[-40, 0], [40, 0]]);
  });
});
