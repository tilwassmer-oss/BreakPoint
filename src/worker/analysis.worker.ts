/// <reference lib="webworker" />
import { AnalysisError, runAnalysis, runTopology, sweepTopology, type AnalysisInput, type AnalysisResult, type RunProgressInfo, type SweepOptions, type TopologyResult } from '../core/analysis';
import { voxelSurface, type TopoOptions } from '../core/topo/optimize';
import { exactDesign } from '../core/topo/geometry';
import { TAG_KEEP, TAG_VOID } from '../core/topo/pipeline';
import { loadManifold } from './manifold';
import { createPool, ParallelError } from './pool';
import { setWasmKernel, wasmKernelActive } from '../core/fem';

export type PublicResult = Omit<AnalysisResult, 'fe'> & {
  /** threads the solver ran on (absent in older results) */
  threads?: number;
  /** solver profile, ms per part (only when requested, for measurements) */
  prof?: Record<string, number>;
};

/** threads: upper limit for the solver threads (default: the CPU cores, at most 8) */
export type WorkerIn =
  | { type: 'run'; input: AnalysisInput; threads?: number; /** return the solver profile */ profile?: boolean; /** false: JS element kernels only (comparison) */ wasm?: boolean }
  /** generative design: topology optimisation with the same set-up */
  | { type: 'topo'; input: AnalysisInput; topo: TopoOptions; threads?: number; wasm?: boolean }
  /** generative design, volume series: mode A at each share, every step sent when done (sweepTopology) */
  | { type: 'sweep'; input: AnalysisInput; topo: TopoOptions; sweep: Omit<SweepOptions, 'onStep' | 'cancelled'>; threads?: number; wasm?: boolean };
export type WorkerOut =
  /** info: all live figures so far (merged), see ProgressInfo; threads: solver threads */
  | { type: 'progress'; stage: string; fraction: number; info?: RunProgressInfo & { threads?: number } }
  | { type: 'done'; result: PublicResult }
  | { type: 'topoDone'; result: TopologyResult & { threads?: number } }
  | { type: 'sweepStep'; index: number; result: TopologyResult & { threads?: number } }
  | { type: 'sweepDone' }
  | { type: 'error'; code: string; message: string };

const ctx = self as unknown as DedicatedWorkerGlobalScope;

ctx.onmessage = async (ev: MessageEvent<WorkerIn>) => {
  const msg = ev.data;
  if (msg.type !== 'run' && msg.type !== 'topo' && msg.type !== 'sweep') return;
  const cores = Math.min(8, Math.max(1, ctx.navigator?.hardwareConcurrency ?? 1));
  setWasmKernel(msg.wasm !== false);
  // the pool is started before the (synchronous) analysis: helpers need this thread's event loop to start
  const pool = await createPool(Math.min(cores, msg.threads ?? cores));
  try {
    let last = 0, lastStage = '';
    let info: RunProgressInfo & { threads?: number; wasm?: boolean } = { threads: pool?.threads ?? 1, wasm: wasmKernelActive() };
    const progress = (stage: string, fraction: number, more?: RunProgressInfo) => {
      if (more) info = { ...info, ...more };
      const now = performance.now();
      // throttled, but a new stage is always shown; the merged info loses nothing in between
      if (now - last < 80 && fraction < 1 && stage === lastStage) return;
      last = now;
      lastStage = stage;
      ctx.postMessage({ type: 'progress', stage, fraction, info } satisfies WorkerOut);
    };
    if (msg.type === 'topo' || msg.type === 'sweep') {
      // live picture: the projections only when new (they are large compared to the other figures)
      const sendProgress = (stage: string, fraction: number, more?: RunProgressInfo) => {
        if (more?.topoProj) {
          info = { ...info, ...more };
          ctx.postMessage({ type: 'progress', stage, fraction, info } satisfies WorkerOut);
          delete info.topoProj;
          last = performance.now();
          return;
        }
        progress(stage, fraction, more);
      };
      let threads = pool?.threads ?? 1;
      const M = await loadManifold().catch(() => null);
      // final mesh: original geometry in the keep zones, keep-free zones cut out (manifold-3d)
      const geometry = (topo: TopologyResult): TopologyResult => {
        try {
          if (!M) throw new Error('manifold-3d not loaded');
          const keepMask = Float32Array.from(topo.tags, (t) => (t === TAG_KEEP ? 1 : 0));
          const keep = keepMask.some((v) => v > 0) ? voxelSurface(topo.grid, topo.elCell, keepMask, 0.5, 0) : null;
          const av = msg.topo.setup?.avoid ?? { shapes: [], bodies: [] };
          const whole = !!msg.topo.setup?.keep.part;
          const voids = whole ? voxelSurface(topo.grid, topo.elCell, Float32Array.from(topo.tags, (t) => (t === TAG_VOID ? 1 : 0)), 0.5, 0) : null;
          const ex = exactDesign(M, topo.surface, msg.input.mesh, keep, { shapes: av.shapes, bodies: av.bodies.map((b) => b.mesh) }, topo.grid.h,
            { wholeOriginal: whole, voids });
          return { ...topo, surface: ex.surface, geometry: ex.status };
        } catch (e) {
          console.warn('design mesh Boolean failed, iso surface kept:', (e as Error).message);
          return { ...topo, geometry: 'failed' };
        }
      };
      const transfer = (topo: TopologyResult) =>
        [topo.rho.buffer, topo.elCell.buffer, topo.surface.positions.buffer, topo.surface.indices.buffer] as ArrayBuffer[];
      if (msg.type === 'sweep') {
        const sweep: SweepOptions = {
          ...msg.sweep,
          onStep: (index, step) => {
            const g = geometry(step);
            ctx.postMessage({ type: 'sweepStep', index, result: { ...g, threads } } satisfies WorkerOut, transfer(g));
          },
        };
        let done = 0;
        try {
          sweepTopology(msg.input, msg.topo, { ...sweep, onStep: (i, st) => { done = i + 1; sweep.onStep!(i, st); } }, sendProgress, { pool: pool ?? undefined });
        } catch (e) {
          if (!(e instanceof ParallelError)) throw e;
          pool?.close();
          threads = 1;
          info = { ...info, threads: 1 };
          // the steps already sent stay; the rest again on one thread (from the start: the continuation needs its predecessor)
          if (done < msg.sweep.volumes.length) sweepTopology(msg.input, msg.topo, { ...sweep, onStep: (i, st) => { if (i >= done) sweep.onStep!(i, st); } }, sendProgress);
        }
        ctx.postMessage({ type: 'sweepDone' } satisfies WorkerOut);
        return;
      }
      let topo: TopologyResult;
      try {
        topo = runTopology(msg.input, msg.topo, sendProgress, { pool: pool ?? undefined });
      } catch (e) {
        if (!(e instanceof ParallelError)) throw e;
        pool?.close();
        threads = 1;
        info = { ...info, threads: 1 };
        topo = runTopology(msg.input, msg.topo, sendProgress);
      }
      progress('geometry', 0);
      topo = geometry(topo);
      progress('geometry', 1);
      ctx.postMessage({ type: 'topoDone', result: { ...topo, threads } } satisfies WorkerOut, transfer(topo));
      return;
    }
    let res: AnalysisResult;
    let threads = pool?.threads ?? 1;
    const prof: Record<string, number> | undefined = msg.profile ? {} : undefined;
    try {
      res = runAnalysis(msg.input, progress, { pool: pool ?? undefined, prof });
    } catch (e) {
      if (!(e instanceof ParallelError)) throw e;
      console.warn('parallel solver failed, again on one thread:', (e as Error).message);
      // a helper got lost: the same again on one thread
      pool?.close();
      threads = 1;
      info = { ...info, threads: 1 };
      res = runAnalysis(msg.input, progress, { prof });
    }
    const { fe: _fe, ...rest } = res;
    const pub: PublicResult = { ...rest, threads, ...(prof ? { prof } : {}) };
    const d = pub.data;
    const buffers = [d.grid.occ, d.nodes.grid, d.nodes.candidate, d.nodes.sG, d.nodes.uG, d.display.positions, d.display.indices,
      d.display.sG, d.display.uG, ...d.nodes.cases.flatMap((c) => [c.sL, c.uL]), ...d.display.cases.flatMap((c) => [c.sL, c.uL])].map((a) => a.buffer as ArrayBuffer);
    ctx.postMessage({ type: 'done', result: pub } satisfies WorkerOut, [...new Set(buffers)]);
  } catch (e) {
    const code = e instanceof AnalysisError ? e.code : 'generic';
    ctx.postMessage({ type: 'error', code, message: String((e as Error)?.message ?? e) } satisfies WorkerOut);
  } finally {
    pool?.close();
  }
};
