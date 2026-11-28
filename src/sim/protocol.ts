/** Messages between the controller (main thread) and the simulation worker. */
import type { SimRequest, SimResult } from '@/core/engine';

export interface WorkerRunRequest {
  type: 'run';
  reqId: number;
  sim: SimRequest;
}

export type WorkerRequest = WorkerRunRequest;

export type WorkerResponse =
  | { type: 'result'; reqId: number; result: SimResult }
  | { type: 'error'; reqId: number; message: string };
