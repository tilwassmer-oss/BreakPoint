/**
 * Phase 4: overhang filter (Langelaar 2016/2017) – forward behaviour, sensitivities by finite differences (alone and in
 * the full density pipeline), and an optimisation that becomes printable without supports.
 */
import { describe, expect, it } from 'vitest';
import { runTopology } from '../src/core/analysis';
import { DEFAULT_MATERIALS } from '../src/core/materials';
import { makeChain } from '../src/core/topo/optimize';
import { OverhangFilter, TAG_DESIGN, TAG_KEEP } from '../src/core/topo/pipeline';
import { mulberry32 } from '../src/core/topo/start';
import { defaultTopoSetup } from '../src/core/topo/setup';
import { beam, facesWithNormal } from './helpers';

const cells = (n: number) => Int32Array.from({ length: n }, (_, i) => i);

/** share of the solid design elements that hang in the air: ρ̄ ≥ 0.5 but every support below < 0.5 */
export function overhangShare(r: { grid: { nx: number; ny: number; nz: number }; elCell: Int32Array; rho: ArrayLike<number>; tags: Uint8Array }, axis: 0 | 1 | 2, up: 1 | -1): number {
  const { nx, ny, nz } = r.grid;
  const dims = [nx, ny, nz];
  const cellEl = new Int32Array(nx * ny * nz).fill(-1);
  r.elCell.forEach((c, e) => { cellEl[c] = e; });
  const ijk = (c: number) => [c % nx, Math.floor(c / nx) % ny, Math.floor(c / (nx * ny))];
  let lo = Infinity;
  r.elCell.forEach((c) => { const p = ijk(c); lo = Math.min(lo, up === 1 ? p[axis] : dims[axis] - 1 - p[axis]); });
  const [a1, a2] = [0, 1, 2].filter((d) => d !== axis);
  let solid = 0, hanging = 0;
  r.elCell.forEach((c, e) => {
    if (r.tags[e] !== TAG_DESIGN || r.rho[e] < 0.5) return;
    const p = ijk(c);
    if ((up === 1 ? p[axis] : dims[axis] - 1 - p[axis]) === lo) return;
    solid++;
    let carried = false;
    for (const [d1, d2] of [[0, 0], [1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const q = p.slice();
      q[axis] -= up; q[a1] += d1; q[a2] += d2;
      if (q.some((v, d) => v < 0 || v >= dims[d])) continue;
      const j = cellEl[q[0] + nx * (q[1] + ny * q[2])];
      if (j >= 0 && r.rho[j] >= 0.5) carried = true;
    }
    if (!carried) hanging++;
  });
  return solid ? hanging / solid : 0;
}

describe('overhang filter', () => {
  it('passes supported material and removes what hangs in the air', () => {
    // 5 × 1 × 4 slab, build along +z: a column at x = 0 and a floating block at x = 4, z = 2..3
    const nx = 5, ny = 1, nz = 4, n = 20;
    const x = new Float64Array(n);
    for (let k = 0; k < nz; k++) x[0 + nx * ny * k] = 1;
    x[4 + nx * ny * 2] = 1; x[4 + nx * ny * 3] = 1;
    // a 45° staircase from the column: (1, z=1), (2, z=2), (3, z=3)
    x[1 + nx * ny * 1] = 1; x[2 + nx * ny * 2] = 1; x[3 + nx * ny * 3] = 1;
    const f = new OverhangFilter(nx, ny, nz, cells(n), 2, 1);
    const out = new Float64Array(n);
    f.forward(x, out);
    for (let k = 0; k < nz; k++) expect(out[nx * ny * k]).toBeGreaterThan(0.99);
    expect(out[1 + nx * ny]).toBeGreaterThan(0.99);
    expect(out[3 + nx * ny * 3]).toBeGreaterThan(0.99);
    expect(out[4 + nx * ny * 2]).toBeLessThan(0.01);
    expect(out[4 + nx * ny * 3]).toBeLessThan(0.02);
    // the same slab printed upside down (plate at z = 3): the block at x = 4 now stands on the plate, the column
    // still stands, and the staircase hangs from the column at 45° – all printable
    const g = new OverhangFilter(nx, ny, nz, cells(n), 2, -1);
    g.forward(x, out);
    expect(out[0]).toBeGreaterThan(0.99);
    expect(out[4 + nx * ny * 2]).toBeGreaterThan(0.99);
    expect(out[1 + nx * ny]).toBeGreaterThan(0.99);
    // a lone element one layer away from anything is removed
    const y = new Float64Array(n);
    y[2 + nx * ny * 1] = 1;
    g.forward(y, out);
    expect(out[2 + nx * ny * 1]).toBeLessThan(0.01);
  });

  for (const [axis, up] of [[2, 1], [0, -1], [1, 1]] as const) {
    it(`sensitivities match finite differences (axis ${axis}, ${up > 0 ? '+' : '−'})`, () => {
      const nx = 5, ny = 4, nz = 6, n = nx * ny * nz;
      const rnd = mulberry32(axis * 10 + up + 5);
      // leave some cells out of the domain
      const elCell = cells(n).filter((c) => (c * 7) % 11 !== 3);
      const m = elCell.length;
      const f = new OverhangFilter(nx, ny, nz, elCell, axis, up);
      const x = Float64Array.from({ length: m }, () => 0.15 + 0.8 * rnd());
      const w = Float64Array.from({ length: m }, () => rnd() - 0.3);
      const out = new Float64Array(m);
      const L = (xx: Float64Array) => { f.forward(xx, out); let s = 0; for (let e = 0; e < m; e++) s += w[e] * out[e]; return s; };
      L(x);
      const g = new Float64Array(m);
      f.backward(w, g);
      const eps = 1e-6;
      let worst = 0;
      for (let e = 0; e < m; e += 7) {
        const xp = Float64Array.from(x), xm = Float64Array.from(x);
        xp[e] += eps; xm[e] -= eps;
        const fd = (L(xp) - L(xm)) / (2 * eps);
        worst = Math.max(worst, Math.abs(fd - g[e]) / Math.max(1e-6, Math.abs(fd)));
      }
      expect(worst).toBeLessThan(1e-4);
    });
  }

  it('full pipeline (Gauss → Heaviside → overhang → tags) matches finite differences', () => {
    const g = { nx: 6, ny: 4, nz: 5, h: 1, origin: [0, 0, 0] as [number, number, number] };
    const n = 120;
    const tags = Uint8Array.from({ length: n }, (_, e) => (e % 13 === 0 ? TAG_KEEP : TAG_DESIGN));
    const { chain } = makeChain(g, cells(n), tags, { filter: 'gauss', rMin: 2, projection: true, beta: 4, overhang: { axis: 2, up: 1 } });
    const rnd = mulberry32(9);
    const x = Float64Array.from({ length: n }, () => 0.1 + 0.8 * rnd());
    const w = Float64Array.from({ length: n }, () => rnd());
    const L = (xx: Float64Array) => { const r = chain.forward(xx); let s = 0; for (let e = 0; e < n; e++) s += w[e] * r[e]; return s; };
    L(x);
    const gx = new Float64Array(n);
    chain.backward(w, gx);
    const eps = 1e-6;
    let worst = 0;
    for (let e = 1; e < n; e += 5) {
      if (tags[e] !== TAG_DESIGN) continue;
      const xp = Float64Array.from(x), xm = Float64Array.from(x);
      xp[e] += eps; xm[e] -= eps;
      const fd = (L(xp) - L(xm)) / (2 * eps);
      worst = Math.max(worst, Math.abs(fd - gx[e]) / Math.max(1e-6, Math.abs(fd)));
    }
    expect(worst).toBeLessThan(1e-4);
  });

  it('makes a cantilever printable without supports, at a moderate cost in stiffness', () => {
    // beam 40 × 4 × 16 mm, clamped at x = 0, load on the end face x = 40, printed lying on its z = 0 face (build +z)
    const PLA = DEFAULT_MATERIALS[0];
    const m = beam(40, 4, 16);
    const inp = { mesh: m, material: PLA, voxelSize: 1, selfWeight: false, fixed: facesWithNormal(m, 0, -1), loads: [{ triangles: facesWithNormal(m, 0, 1), kg: 5 }] };
    const ref = runTopology(inp, { volume: 0.35, maxIter: 150 }, () => {});
    const oh = runTopology(inp, { volume: 0.35, maxIter: 150, setup: { ...defaultTopoSetup(0.35), overhang: { axis: 2, up: 1 } } }, () => {});
    const shareRef = overhangShare(ref, 2, 1), shareOh = overhangShare(oh, 2, 1);
    console.log(`overhang share: without ${(shareRef * 100).toFixed(1)} %, with filter ${(shareOh * 100).toFixed(1)} %; stiffness ${(ref.compliance0 / ref.compliance).toFixed(3)} → ${(oh.compliance0 / oh.compliance).toFixed(3)}; volume ${oh.volume.toFixed(3)}`);
    expect(oh.method.overhang).toEqual({ axis: 2, up: 1 });
    expect(Math.abs(oh.volume - 0.35)).toBeLessThan(0.02);
    expect(shareOh).toBeLessThan(0.02);
    expect(shareOh).toBeLessThan(shareRef);
    // the restriction costs stiffness, but the shape stays useful
    expect(oh.compliance0 / oh.compliance).toBeGreaterThan(0.6 * (ref.compliance0 / ref.compliance));
  }, 240000);
});
