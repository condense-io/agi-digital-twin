/**
 * Exercises the worker code path in Node: a fake Worker runs the real sim.worker module in-process
 * (asynchronously, with structuredClone transfer semantics), so the controller's message protocol,
 * transferables, async load / inject and "latest request wins" logic are covered.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { SimController } from '@/core/contracts';
import type { WorkerRequest, WorkerResponse } from '@/sim/protocol';

type Handler = (e: { data: unknown }) => void;
const scope: { onmessage: Handler | null; postMessage: (msg: unknown, transfer?: Transferable[]) => void } = {
  onmessage: null,
  postMessage: () => undefined,
};
let active: FakeWorker | null = null;
let transferred = 0;

class FakeWorker {
  onmessage: ((e: MessageEvent<WorkerResponse>) => void) | null = null;
  onerror: ((e: ErrorEvent) => void) | null = null;
  terminated = false;
  constructor(
    readonly url: URL,
    readonly opts?: WorkerOptions,
  ) {
    active = this;
  }
  postMessage(msg: WorkerRequest) {
    const copy = structuredClone(msg);
    setTimeout(() => {
      if (!this.terminated) scope.onmessage?.({ data: copy });
    }, 0);
  }
  terminate() {
    this.terminated = true;
  }
}

const g = globalThis as Record<string, unknown>;
const saved = { self: g.self, Worker: g.Worker };

beforeAll(async () => {
  scope.postMessage = (msg, transfer = []) => {
    transferred += transfer.length;
    const copy = structuredClone(msg, { transfer });
    const w = active;
    setTimeout(() => {
      if (w && !w.terminated) w.onmessage?.({ data: copy } as MessageEvent<WorkerResponse>);
    }, 0);
  };
  g.self = scope;
  g.Worker = FakeWorker;
  await import('@/sim/sim.worker');
});

afterAll(() => {
  g.self = saved.self;
  g.Worker = saved.Worker;
});

describe('worker-backed controller', () => {
  let sim: SimController;

  it('loads asynchronously through the worker with transferred buffers', { timeout: 60_000 }, async () => {
    const { createSim } = await import('@/sim/realSim');
    sim = createSim({ worker: true });
    expect(active?.url.pathname.endsWith('sim.worker.ts')).toBe(true);
    expect(active?.opts?.type).toBe('module');
    const p = sim.load('stop-go', 5);
    expect(sim.current()).toBeNull(); // not computed yet
    await p;
    expect(transferred).toBe(4); // time, f32, u8, u16
    expect(sim.duration).toBeCloseTo(210, 6);
    expect(sim.track).not.toBeNull();
    sim.seek(50);
    expect(sim.current()!.t).toBeCloseTo(50, 6);
  });

  it('inject re-simulates in the background and keeps the playhead; latest request wins', { timeout: 60_000 }, async () => {
    let changes = 0;
    sim.subscribe(() => changes++);
    sim.seek(60);
    sim.inject({ id: 'a', target: 'gnss', kind: 'bias', atS: 61, durationS: 20, params: { value: 20 } });
    sim.inject({ id: 'b', target: 'sas', kind: 'bias', atS: 61, durationS: 20, params: { value: 20 } });
    expect(sim.faults.map((f) => f.id)).toEqual(['a', 'b']);
    // Until the worker answers, playback continues on the previous history.
    expect(sim.current()!.sensors.find((s) => s.id === 'gnss')!.health).toBe('NORMAL');
    await new Promise((r) => setTimeout(r, 0));
    await waitFor(() => sim.events.some((e) => e.kind === 'fault' && e.id === 'b'));
    expect(sim.time).toBeCloseTo(60, 6);
    sim.seek(75);
    const f = sim.current()!;
    expect(f.sensors.find((s) => s.id === 'gnss')!.health).toBe('ALARM');
    expect(f.sensors.find((s) => s.id === 'sas')!.health).toBe('ALARM');
    expect(changes).toBeGreaterThan(2);
  });

  it('dispose terminates the worker', () => {
    const w = active!;
    sim.dispose();
    expect(w.terminated).toBe(true);
  });
});

async function waitFor(cond: () => boolean, timeoutMs = 20_000) {
  const t0 = Date.now();
  while (!cond()) {
    if (Date.now() - t0 > timeoutMs) throw new Error('timed out waiting for the worker');
    await new Promise((r) => setTimeout(r, 5));
  }
}
