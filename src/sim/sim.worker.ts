/// <reference lib="webworker" />
/**
 * Simulation worker: owns the compute-ahead engine (truth cache included) and posts each run's frame
 * history back with its typed-array buffers transferred (zero-copy). The track geometry belongs to the
 * cached scenario, so it is structured-cloned (copied), never transferred.
 */
import { runScenario } from '@/core/engine';
import { historyTransferables } from '@/core/history';
import type { WorkerRequest, WorkerResponse } from './protocol';

const scope = self as unknown as DedicatedWorkerGlobalScope;

scope.onmessage = (e: MessageEvent<WorkerRequest>) => {
  const req = e.data;
  if (req.type !== 'run') return;
  try {
    const t0 = performance.now();
    const result = runScenario(req.sim);
    result.computeMs = performance.now() - t0;
    const msg: WorkerResponse = { type: 'result', reqId: req.reqId, result };
    scope.postMessage(msg, historyTransferables(result.history));
  } catch (err) {
    const msg: WorkerResponse = { type: 'error', reqId: req.reqId, message: err instanceof Error ? err.message : String(err) };
    scope.postMessage(msg);
  }
};
