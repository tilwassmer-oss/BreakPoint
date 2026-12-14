/// <reference lib="webworker" />
/**
 * Helper thread of the solver pool (see pool.ts): runs its chunk of the element loop of K·x, or of a job's element
 * loop (core/nlkernels.ts), for each phase.
 */
import { kernelFor } from '../core/fem';
import { wasmKernelFor } from '../core/wasmkernel';
import { loopContext, type LoopContext } from '../core/nlkernels';
import { ACK, CMD, CMD_PAUSE, CMD_STOP, JOB_BASE, LEVEL, OP, PHASE, REM, SEQ, type HelperIn } from './pool';

const ctx = self as unknown as DedicatedWorkerGlobalScope;
let ctrl: Int32Array;
const levels = new Map<number, Extract<HelperIn, { type: 'level' }> & { kern: (a: number, b: number) => void }>();
const jobs = new Map<number, { job: Extract<HelperIn, { type: 'job' }>['job']; ctx: LoopContext; ranges: [number, number][] | null }>();

const ack = () => {
  Atomics.add(ctrl, ACK, 1);
  Atomics.notify(ctrl, ACK);
};

ctx.onmessage = (e: MessageEvent<HelperIn>) => {
  const m = e.data;
  if (m.type === 'init') {
    ctrl = m.ctrl;
    ctx.postMessage({ type: 'ready' });
  } else if (m.type === 'level') {
    // the SIMD kernel on the shared WebAssembly memory if the pool put the level there (else, or if it fails, JS)
    const wk = m.wasm ? wasmKernelFor(m.K1, 0, m.wasm.mem) : null;
    const js = kernelFor(m.K1);
    const o = m.wasm;
    const kern = wk && o
      ? (a: number, b: number) => wk.run(o.en, m.w ? o.w : 0, a, b, m.scale, o.x, o.y)
      : (a: number, b: number) => js(m.en.subarray(a * 8, b * 8), m.w ? m.w.subarray(a, b) : null, b - a, m.scale, m.X, m.Y);
    levels.set(m.id, { ...m, kern });
    ack();
  } else if (m.type === 'job') {
    jobs.set(m.id, { job: m.job, ctx: loopContext(m.job), ranges: m.ranges });
    ack();
  } else if (m.type === 'update') {
    const j = jobs.get(m.id);
    if (j) Object.assign(j.job.arrays, m.arrays); // the loops read the arrays from this object at every call
    ack();
  } else if (m.type === 'run') {
    loop();
  }
};

/** Blocks this thread until the pool pauses or is released; the event loop is not needed meanwhile. */
function loop(): void {
  let seen = Atomics.load(ctrl, SEQ);
  ack(); // in the loop: the pool may send commands now
  for (;;) {
    Atomics.wait(ctrl, SEQ, seen);
    seen = Atomics.load(ctrl, SEQ);
    const cmd = Atomics.load(ctrl, CMD);
    if (cmd === CMD_PAUSE) return;
    if (cmd === CMD_STOP) break;
    const id = Atomics.load(ctrl, LEVEL), phase = Atomics.load(ctrl, PHASE);
    if (id >= JOB_BASE) {
      const j = jobs.get(id);
      if (!j?.ranges) continue; // this helper has no chunk in that job
      const [a, b] = j.ranges[phase];
      if (b > a) j.ctx.run(Atomics.load(ctrl, OP), a, b);
    } else {
      const L = levels.get(id);
      if (!L) continue; // this helper has no chunk on that level
      const [a, b] = L.ranges[phase];
      if (b > a) L.kern(a, b);
    }
    if (Atomics.sub(ctrl, REM, 1) === 1) Atomics.notify(ctrl, REM);
  }
  levels.clear();
  jobs.clear();
}
