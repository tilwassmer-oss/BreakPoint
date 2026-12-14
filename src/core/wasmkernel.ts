/**
 * K·x element kernel as WebAssembly with 128-bit SIMD (two f64 per instruction), generated at run time like the
 * unrolled JS kernel of fem.ts (kernelFor): the entries of the unit element matrix K1 are constants in the code.
 *
 * No toolchain and no dependency: the module is encoded byte by byte below (WebAssembly binary format 1.0 with the
 * SIMD proposal, available in every current browser and in Node ≥ 16.4). Where WebAssembly or SIMD is missing (or
 * code generation is blocked), `wasmKernelFor` returns null and the solver keeps the JS kernel.
 *
 * Memory layout (byte offsets passed per call): en (Int32, 8 per element), w (Float64 per element, 0 = none),
 * x and y (Float64, 3 per node). The kernel adds s·K1·x_e into y for elements [e0, e1), s = scale·w_e.
 *
 * Per element: the 24 entries of x_e are splatted into 24 v128 locals; the rows are taken in pairs
 * (x/y rows of each node, then the z rows of node pairs (0,1), (2,3), …), each pair is Σ_c (K1[r][c], K1[r'][c])·x_c,
 * i.e. 288 f64x2 multiply-adds for the 576 entries. The sums run in a different order than the JS kernel, so
 * results agree to round-off (tests/wasmkernel.test.ts), not bit for bit.
 */

export type WasmKernel = {
  /** run on the module's memory: byte offsets of en, w (0 = no weights), x, y; elements [e0, e1) */
  run: (en: number, w: number, e0: number, e1: number, scale: number, x: number, y: number) => void;
  memory: WebAssembly.Memory;
};

const uleb = (n: number): number[] => {
  const out: number[] = [];
  do {
    let b = n & 0x7f;
    n >>>= 7;
    if (n) b |= 0x80;
    out.push(b);
  } while (n);
  return out;
};
const sleb = (n: number): number[] => {
  const out: number[] = [];
  for (;;) {
    const b = n & 0x7f;
    n >>= 7;
    if ((n === 0 && (b & 0x40) === 0) || (n === -1 && (b & 0x40) !== 0)) { out.push(b); return out; }
    out.push(b | 0x80);
  }
};
const vec = (items: number[][]): number[] => [...uleb(items.length), ...items.flat()];
const section = (id: number, body: number[]): number[] => [id, ...uleb(body.length), ...body];
const name = (t: string): number[] => [...uleb(t.length), ...[...t].map((c) => c.charCodeAt(0))];
const f64bytes = (v: number): number[] => Array.from(new Uint8Array(new Float64Array([v]).buffer));

// opcodes
const I32 = 0x7f, F64 = 0x7c, V128 = 0x7b;
const LOCAL_GET = 0x20, LOCAL_SET = 0x21, LOCAL_TEE = 0x22;
const I32_LOAD = 0x28, F64_LOAD = 0x2b, F64_STORE = 0x39;
const I32_ADD = 0x6a, I32_MUL = 0x6c, I32_SHL = 0x74, I32_LT_U = 0x49, I32_EQZ = 0x45;
const F64_ADD = 0xa0, F64_MUL = 0xa2;
const SIMD = 0xfd;
const V_LOAD = [SIMD, ...uleb(0)], V_STORE = [SIMD, ...uleb(11)], V_CONST = [SIMD, ...uleb(12)];
const F64X2_SPLAT = [SIMD, ...uleb(20)], F64X2_EXTRACT = [SIMD, ...uleb(33)];
const F64X2_ADD = [SIMD, ...uleb(240)], F64X2_MUL = [SIMD, ...uleb(242)];
const memarg = (align: number, offset: number) => [...uleb(align), ...uleb(offset)];

/** the encoded module for one K1 (24×24, row-major) */
export function kernelModule(K1: Float64Array, shared = false): Uint8Array<ArrayBuffer> {
  // params: 0 en, 1 w, 2 e0, 3 e1, 4 scale (f64), 5 x, 6 y
  const P_EN = 0, P_W = 1, P_E = 2, P_E1 = 3, P_SCALE = 4, P_X = 5, P_Y = 6;
  // locals: 7..14 node x-addresses (i32, byte offset of x of node a), 15..22 node y-addresses, 23 s (f64),
  // 24..47 splatted x (v128), 48 acc (v128)
  const L_XA = 7, L_YA = 15, L_S = 23, L_XV = 24, L_ACC = 48;
  const body: number[] = [];
  const emit = (...b: (number | number[])[]) => { for (const v of b) Array.isArray(v) ? body.push(...v) : body.push(v); };
  // if e0 >= e1 return
  emit(LOCAL_GET, P_E, LOCAL_GET, P_E1, I32_LT_U, I32_EQZ, 0x04, 0x40, 0x0f, 0x0b);
  // loop
  emit(0x03, 0x40);
  {
    // node addresses: n = en[e*8 + a] * 24 (bytes of 3 f64)
    for (let a = 0; a < 8; a++) {
      emit(LOCAL_GET, P_E, 0x41, ...sleb(5), I32_SHL, LOCAL_GET, P_EN, I32_ADD, I32_LOAD, memarg(2, a * 4));
      emit(0x41, ...sleb(24), I32_MUL, LOCAL_TEE, L_XA + a);
      emit(LOCAL_GET, P_Y, I32_ADD, LOCAL_SET, L_YA + a);
      emit(LOCAL_GET, L_XA + a, LOCAL_GET, P_X, I32_ADD, LOCAL_SET, L_XA + a);
    }
    // s = scale * (w ? w[e] : 1)
    emit(LOCAL_GET, P_SCALE);
    emit(LOCAL_GET, P_W, 0x04, F64); // if (result f64)
    emit(LOCAL_GET, P_E, 0x41, ...sleb(3), I32_SHL, LOCAL_GET, P_W, I32_ADD, F64_LOAD, memarg(3, 0));
    emit(0x05, 0x44, ...f64bytes(1), 0x0b);
    emit(F64_MUL, LOCAL_SET, L_S);
    // splat x_e
    for (let a = 0; a < 8; a++) for (let d = 0; d < 3; d++) {
      emit(LOCAL_GET, L_XA + a, F64_LOAD, memarg(3, d * 8), F64X2_SPLAT, LOCAL_SET, L_XV + a * 3 + d);
    }
    const pairSum = (r0: number, r1: number) => {
      let first = true;
      for (let c = 0; c < 24; c++) {
        const k0 = K1[r0 * 24 + c], k1 = K1[r1 * 24 + c];
        if (k0 === 0 && k1 === 0) continue;
        emit(V_CONST, ...f64bytes(k0), ...f64bytes(k1), LOCAL_GET, L_XV + c, F64X2_MUL);
        if (!first) emit(F64X2_ADD);
        first = false;
      }
      if (first) emit(V_CONST, ...new Array(16).fill(0));
      // times s
      emit(LOCAL_GET, L_S, F64X2_SPLAT, F64X2_MUL);
    };
    // x/y rows of each node: y[a].xy += acc
    for (let a = 0; a < 8; a++) {
      emit(LOCAL_GET, L_YA + a, LOCAL_GET, L_YA + a, V_LOAD, memarg(3, 0));
      pairSum(a * 3, a * 3 + 1);
      emit(F64X2_ADD, V_STORE, memarg(3, 0));
    }
    // z rows of node pairs
    for (let a = 0; a < 8; a += 2) {
      pairSum(a * 3 + 2, (a + 1) * 3 + 2);
      emit(LOCAL_SET, L_ACC);
      for (const [b, lane] of [[a, 0], [a + 1, 1]] as const) {
        emit(LOCAL_GET, L_YA + b, LOCAL_GET, L_YA + b, F64_LOAD, memarg(3, 16));
        emit(LOCAL_GET, L_ACC, F64X2_EXTRACT, lane, F64_ADD, F64_STORE, memarg(3, 16));
      }
    }
    // e++ ; br_if e < e1
    emit(LOCAL_GET, P_E, 0x41, ...sleb(1), I32_ADD, LOCAL_TEE, P_E, LOCAL_GET, P_E1, I32_LT_U, 0x0d, 0x00);
  }
  emit(0x0b); // end loop
  emit(0x0b); // end func
  const locals = vec([[...uleb(16), I32], [...uleb(1), F64], [...uleb(25), V128]]);
  const func = [...locals, ...body];
  const bytes = [
    0x00, 0x61, 0x73, 0x6d, 0x01, 0x00, 0x00, 0x00,
    ...section(1, vec([[0x60, ...vec([[I32], [I32], [I32], [I32], [F64], [I32], [I32]]), ...vec([])]])),
    // import env.mem (shared: flags 3 with a maximum)
    ...section(2, vec([[...name('env'), ...name('mem'), 0x02, ...(shared ? [0x03, ...uleb(1), ...uleb(65536)] : [0x00, ...uleb(1)])]])),
    ...section(3, vec([[0]])),
    ...section(7, vec([[...name('k'), 0x00, ...uleb(0)]])),
    ...section(10, vec([[...uleb(func.length), ...func]])),
  ];
  return new Uint8Array(bytes);
}

const moduleCache = new WeakMap<Float64Array, WebAssembly.Module | null>();

/** compiled module for K1, or null where WebAssembly SIMD is not available */
export function wasmModuleFor(K1: Float64Array, shared = false): WebAssembly.Module | null {
  if (!shared && moduleCache.has(K1)) return moduleCache.get(K1)!;
  let m: WebAssembly.Module | null = null;
  try {
    if (typeof WebAssembly !== 'undefined') m = new WebAssembly.Module(kernelModule(K1, shared));
  } catch {
    m = null;
  }
  if (!shared) moduleCache.set(K1, m);
  return m;
}

/** an instance of the kernel on `memory` (new memory of `bytes` if none is given) */
export function wasmKernelFor(K1: Float64Array, bytes: number, memory?: WebAssembly.Memory): WasmKernel | null {
  const shared = !!memory && typeof SharedArrayBuffer !== 'undefined' && memory.buffer instanceof SharedArrayBuffer;
  const mod = wasmModuleFor(K1, shared);
  if (!mod) return null;
  try {
    const mem = memory ?? new WebAssembly.Memory({ initial: Math.max(1, Math.ceil(bytes / 65536)) });
    const inst = new WebAssembly.Instance(mod, { env: { mem } });
    return { run: inst.exports.k as WasmKernel['run'], memory: mem };
  } catch {
    return null;
  }
}

/**
 * Kernel of the Galerkin coarse levels: y += K_e · x_e with a full 24×24 matrix per element (row-major, 576 f64 from
 * byte offset K + e·4608). x_e is packed into 12 v128 pairs (dofs 2k, 2k+1); each row is 12 f64x2 multiply-adds of
 * contiguous matrix entries, then the two lanes are added. Generic (no constants): one module for all levels.
 */
export type WasmKelKernel = {
  /** byte offsets of en, K, x, y; elements [e0, e1) */
  run: (en: number, K: number, e0: number, e1: number, x: number, y: number) => void;
  memory: WebAssembly.Memory;
};

const F64X2_REPLACE = [SIMD, ...uleb(34)];

export function kelModule(shared = false): Uint8Array<ArrayBuffer> {
  // params: 0 en, 1 K, 2 e0, 3 e1, 4 x, 5 y; locals: 6..13 x-addresses, 14..21 y-addresses, 22 K-address,
  // 23..34 packed x_e (v128), 35 acc (v128)
  const P_EN = 0, P_K = 1, P_E = 2, P_E1 = 3, P_X = 4, P_Y = 5, L_XA = 6, L_YA = 14, L_KA = 22, L_XV = 23, L_ACC = 35;
  const body: number[] = [];
  const emit = (...b: (number | number[])[]) => { for (const v of b) Array.isArray(v) ? body.push(...v) : body.push(v); };
  emit(LOCAL_GET, P_E, LOCAL_GET, P_E1, I32_LT_U, I32_EQZ, 0x04, 0x40, 0x0f, 0x0b);
  // K-address of element e0
  emit(LOCAL_GET, P_E, 0x41, ...sleb(4608), I32_MUL, LOCAL_GET, P_K, I32_ADD, LOCAL_SET, L_KA);
  emit(0x03, 0x40);
  {
    for (let a = 0; a < 8; a++) {
      emit(LOCAL_GET, P_E, 0x41, ...sleb(5), I32_SHL, LOCAL_GET, P_EN, I32_ADD, I32_LOAD, memarg(2, a * 4));
      emit(0x41, ...sleb(24), I32_MUL, LOCAL_TEE, L_XA + a);
      emit(LOCAL_GET, P_Y, I32_ADD, LOCAL_SET, L_YA + a);
      emit(LOCAL_GET, L_XA + a, LOCAL_GET, P_X, I32_ADD, LOCAL_SET, L_XA + a);
    }
    const xload = (i: number) => emit(LOCAL_GET, L_XA + ((i / 3) | 0), F64_LOAD, memarg(3, (i % 3) * 8));
    for (let k = 0; k < 12; k++) {
      xload(2 * k);
      emit(F64X2_SPLAT);
      xload(2 * k + 1);
      emit(F64X2_REPLACE, 1, LOCAL_SET, L_XV + k);
    }
    for (let r = 0; r < 24; r++) {
      for (let k = 0; k < 12; k++) {
        emit(LOCAL_GET, L_KA, V_LOAD, memarg(3, r * 192 + k * 16), LOCAL_GET, L_XV + k, F64X2_MUL);
        if (k) emit(F64X2_ADD);
      }
      emit(LOCAL_SET, L_ACC);
      const a = (r / 3) | 0, off = (r % 3) * 8;
      emit(LOCAL_GET, L_YA + a, LOCAL_GET, L_YA + a, F64_LOAD, memarg(3, off));
      emit(LOCAL_GET, L_ACC, F64X2_EXTRACT, 0, LOCAL_GET, L_ACC, F64X2_EXTRACT, 1, F64_ADD, F64_ADD, F64_STORE, memarg(3, off));
    }
    emit(LOCAL_GET, L_KA, 0x41, ...sleb(4608), I32_ADD, LOCAL_SET, L_KA);
    emit(LOCAL_GET, P_E, 0x41, ...sleb(1), I32_ADD, LOCAL_TEE, P_E, LOCAL_GET, P_E1, I32_LT_U, 0x0d, 0x00);
  }
  emit(0x0b, 0x0b);
  const locals = vec([[...uleb(17), I32], [...uleb(13), V128]]);
  const func = [...locals, ...body];
  const bytes = [
    0x00, 0x61, 0x73, 0x6d, 0x01, 0x00, 0x00, 0x00,
    ...section(1, vec([[0x60, ...vec([[I32], [I32], [I32], [I32], [I32], [I32]]), ...vec([])]])),
    ...section(2, vec([[...name('env'), ...name('mem'), 0x02, ...(shared ? [0x03, ...uleb(1), ...uleb(65536)] : [0x00, ...uleb(1)])]])),
    ...section(3, vec([[0]])),
    ...section(7, vec([[...name('k'), 0x00, ...uleb(0)]])),
    ...section(10, vec([[...uleb(func.length), ...func]])),
  ];
  return new Uint8Array(bytes);
}

let kelMod: WebAssembly.Module | null | undefined;

/** an instance of the Galerkin kernel on a new memory of `bytes` (null without WebAssembly SIMD) */
export function wasmKelKernel(bytes: number): WasmKelKernel | null {
  if (kelMod === undefined) {
    try {
      kelMod = typeof WebAssembly !== 'undefined' ? new WebAssembly.Module(kelModule()) : null;
    } catch {
      kelMod = null;
    }
  }
  if (!kelMod) return null;
  try {
    const mem = new WebAssembly.Memory({ initial: Math.max(1, Math.ceil(bytes / 65536)) });
    const inst = new WebAssembly.Instance(kelMod, { env: { mem } });
    return { run: inst.exports.k as WasmKelKernel['run'], memory: mem };
  } catch {
    return null;
  }
}
