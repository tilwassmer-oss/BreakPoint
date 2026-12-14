/**
 * K·x element kernels as WebAssembly SIMD (core/wasmkernel.ts): the same products as the unrolled JS kernels (the
 * fine levels with the unit matrix K1, the Galerkin coarse levels with one matrix per element). The sums run in a
 * different order, so the results agree to round-off (1e-13 here); a whole analysis and a topology run give the same
 * numbers with either kernel.
 */
import { appendFileSync } from 'node:fs';
import { afterAll, describe, expect, it } from 'vitest';
import { runAnalysis, runTopology } from '../src/core/analysis';
import { buildLevel, kernelFor, matvec, setWasmKernel } from '../src/core/fem';
import { buildHex8 } from '../src/core/hex8';
import { DEFAULT_MATERIALS } from '../src/core/materials';
import { kelModule, kernelModule, wasmKelKernel, wasmKernelFor } from '../src/core/wasmkernel';
import { beam, facesWithNormal } from './helpers';

const LOG = process.env.WASM_LOG;
const PLA = DEFAULT_MATERIALS.find((m) => m.id === 'pla')!;
afterAll(() => setWasmKernel(true));

function level(nx: number, ny: number, nz: number, seed = 1) {
  let a = seed;
  const rnd = () => ((a = (a * 16807) % 2147483647) / 2147483647);
  const cw = new Float64Array(nx * ny * nz).map(() => 0.001 + rnd());
  const L = buildLevel(nx, ny, nz, 1, cw, buildHex8(0.35).K, 2000, true);
  const x = new Float64Array(L.nNodes * 3).map(() => rnd() - 0.5);
  return { L, x };
}

describe('WebAssembly SIMD element kernel', () => {
  it('is a valid module and available in this runtime', () => {
    const { L } = level(2, 2, 2);
    expect(WebAssembly.validate(kernelModule(L.K1))).toBe(true);
    expect(wasmKernelFor(L.K1, 1 << 16)).not.toBeNull();
  });

  it('gives the products of the JS kernel (weights, sub-ranges, no weights)', () => {
    const { L, x } = level(9, 7, 5);
    const nDof = L.nNodes * 3;
    const ref = new Float64Array(nDof);
    kernelFor(L.K1)(L.elNodes, L.elW, L.nEl, L.scale, x, ref);
    const k = wasmKernelFor(L.K1, L.nEl * 40 + nDof * 16)!;
    const buf = k.memory.buffer;
    const en = 0, w = L.nEl * 32, xo = L.nEl * 40, yo = xo + nDof * 8;
    new Int32Array(buf, en, L.nEl * 8).set(L.elNodes);
    new Float64Array(buf, w, L.nEl).set(L.elW!);
    new Float64Array(buf, xo, nDof).set(x);
    const Y = new Float64Array(buf, yo, nDof);
    // two sub-ranges in a row equal the whole range
    const mid = Math.floor(L.nEl / 3);
    k.run(en, w, 0, mid, L.scale, xo, yo);
    k.run(en, w, mid, L.nEl, L.scale, xo, yo);
    let d = 0, m = 0;
    for (let i = 0; i < nDof; i++) { d = Math.max(d, Math.abs(Y[i] - ref[i])); m = Math.max(m, Math.abs(ref[i])); }
    expect(d / m).toBeLessThan(1e-13);
    // without weights (w = 0)
    const ref1 = new Float64Array(nDof);
    kernelFor(L.K1)(L.elNodes, null, L.nEl, L.scale, x, ref1);
    Y.fill(0);
    k.run(en, 0, 0, L.nEl, L.scale, xo, yo);
    d = 0;
    for (let i = 0; i < nDof; i++) d = Math.max(d, Math.abs(Y[i] - ref1[i]));
    expect(d / m).toBeLessThan(1e-13);
    // an empty range changes nothing
    const before = Float64Array.from(Y);
    k.run(en, w, 5, 5, L.scale, xo, yo);
    expect(Y).toEqual(before);
  });

  it('matvec agrees with and without it, and is faster', () => {
    const { L, x } = level(40, 20, 30, 7);
    for (let i = 0; i < 3 * (L.nx + 1) * (L.ny + 1); i++) L.fixed[i] = 1;
    const yW = new Float64Array(x.length), yJ = new Float64Array(x.length);
    setWasmKernel(true);
    matvec(L, x, yW);
    setWasmKernel(false);
    matvec(L, x, yJ);
    let d = 0, m = 0;
    for (let i = 0; i < x.length; i++) { d = Math.max(d, Math.abs(yW[i] - yJ[i])); m = Math.max(m, Math.abs(yJ[i])); }
    expect(d / m).toBeLessThan(1e-13);
    const time = (on: boolean) => {
      setWasmKernel(on);
      for (let r = 0; r < 3; r++) matvec(L, x, yW);
      const t = performance.now();
      for (let r = 0; r < 20; r++) matvec(L, x, yW);
      return (performance.now() - t) / 20;
    };
    const tj = time(false), tw = time(true), tj2 = time(false), tw2 = time(true);
    const js = Math.min(tj, tj2), wasm = Math.min(tw, tw2);
    if (LOG) appendFileSync(LOG, `matvec ${L.nEl} el: JS ${js.toFixed(2)} ms (${(1000 * js / L.nEl).toFixed(3)} µs/el), WASM ${wasm.toFixed(2)} ms (${(1000 * wasm / L.nEl).toFixed(3)} µs/el), ×${(js / wasm).toFixed(2)}\n`);
    // measured 1.6× in Node; asserted loosely (timings on a shared CI machine vary)
    expect(wasm).toBeLessThan(js * 1.1);
  });

  it('an analysis and a topology run give the same numbers with either kernel', () => {
    const m = beam(30, 6, 10);
    // fine level above WASM_MIN_ELEMENTS, Galerkin coarse level above its threshold: both WASM kernels run
    const inp = { mesh: m, material: PLA, voxelSize: 0.6, selfWeight: false, fixed: facesWithNormal(m, 0, -1), loads: [{ triangles: facesWithNormal(m, 0, 1), kg: 5 }] };
    setWasmKernel(true);
    const t0 = performance.now();
    const a = runAnalysis(inp);
    const ta = performance.now();
    const ta2 = runTopology(inp, { volume: 0.4, maxIter: 15 });
    const tw = performance.now();
    setWasmKernel(false);
    const b = runAnalysis(inp);
    const tb = performance.now();
    const tb2 = runTopology(inp, { volume: 0.4, maxIter: 15 });
    const tj = performance.now();
    expect(Math.abs(a.maxStress / b.maxStress - 1)).toBeLessThan(1e-10);
    expect(Math.abs(a.maxDisplacement / b.maxDisplacement - 1)).toBeLessThan(1e-10);
    expect(Math.abs(ta2.compliance / tb2.compliance - 1)).toBeLessThan(1e-9);
    if (LOG) appendFileSync(LOG, `analysis WASM ${(ta - t0).toFixed(0)} ms vs JS ${(tb - tw).toFixed(0)} ms; topology 15 it WASM ${(tw - ta).toFixed(0)} ms vs JS ${(tj - tb).toFixed(0)} ms\n`);
  }, 300_000);

  it('Galerkin kernel: one 24×24 matrix per element gives the plain product, and is faster', () => {
    expect(WebAssembly.validate(kelModule())).toBe(true);
    const { L, x } = level(24, 16, 16, 3);
    const nDof = L.nNodes * 3, nEl = L.nEl;
    let a = 5;
    const rnd = () => ((a = (a * 16807) % 2147483647) / 2147483647) - 0.5;
    const en = 0, K = nEl * 32, xo = K + nEl * 4608, yo = xo + nDof * 8;
    const k = wasmKelKernel(yo + nDof * 8)!;
    expect(k).not.toBeNull();
    const buf = k.memory.buffer;
    new Int32Array(buf, en, nEl * 8).set(L.elNodes);
    const Kel = new Float64Array(buf, K, nEl * 576);
    for (let i = 0; i < Kel.length; i++) Kel[i] = rnd();
    new Float64Array(buf, xo, nDof).set(x);
    const Y = new Float64Array(buf, yo, nDof);
    const ref = new Float64Array(nDof);
    const plain = () => {
      ref.fill(0);
      for (let e = 0; e < nEl; e++) for (let r = 0; r < 24; r++) {
        let v = 0;
        for (let c = 0; c < 24; c++) v += Kel[e * 576 + r * 24 + c] * x[L.elNodes[e * 8 + ((c / 3) | 0)] * 3 + (c % 3)];
        ref[L.elNodes[e * 8 + ((r / 3) | 0)] * 3 + (r % 3)] += v;
      }
    };
    plain();
    const mid = Math.floor(nEl / 2);
    k.run(en, K, 0, mid, xo, yo);
    k.run(en, K, mid, nEl, xo, yo);
    let d = 0, m = 0;
    for (let i = 0; i < nDof; i++) { d = Math.max(d, Math.abs(Y[i] - ref[i])); m = Math.max(m, Math.abs(ref[i])); }
    expect(d / m).toBeLessThan(1e-13);
    const time = (f: () => void) => { for (let r = 0; r < 2; r++) f(); const t = performance.now(); for (let r = 0; r < 10; r++) f(); return (performance.now() - t) / 10; };
    const tp = time(plain), tw = time(() => { Y.fill(0); k.run(en, K, 0, nEl, xo, yo); });
    if (LOG) appendFileSync(LOG, `Galerkin kernel ${nEl} el: plain JS ${tp.toFixed(2)} ms, WASM ${tw.toFixed(2)} ms (${(1000 * tw / nEl).toFixed(3)} µs/el)\n`);
    expect(tw).toBeLessThan(tp);
  });
});
