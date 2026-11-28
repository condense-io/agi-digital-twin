/**
 * Framework-agnostic polling with the behaviour every live view needs:
 *  - a fixed period after success, exponential backoff (with jitter) after errors;
 *  - paused while the tab is hidden (in-flight request aborted), immediate refresh when visible again;
 *  - stop() aborts the in-flight request (component unmount);
 *  - status 'stale' when the data's own timestamp, or the last successful fetch, is older than 30 s.
 * React binds to it through ./hooks.ts (useSyncExternalStore); the live sim uses it directly.
 */
export type PollStatus = 'idle' | 'loading' | 'live' | 'stale' | 'error' | 'paused';

export interface PollState<T> {
  data: T | null;
  status: PollStatus;
  /** Short user-facing description of the last failure (null after a success). */
  error: string | null;
  /** Consecutive failures. */
  failures: number;
  /** Client wall time (ms) of the last successful fetch. */
  lastSuccessAt: number | null;
  /** Server clock minus client clock, seconds (from the last response that carried a server time). */
  clockOffsetS: number;
  /** Delay before the next scheduled fetch, ms (null when nothing is scheduled). */
  nextDelayMs: number | null;
}

export interface VisibilitySource {
  hidden(): boolean;
  subscribe(fn: () => void): () => void;
}

export interface PollerOptions<T> {
  fetcher: (signal: AbortSignal) => Promise<T>;
  /** Poll period, ms. 0 = fetch once (on start and on refresh()); errors still retry with backoff. */
  intervalMs: number;
  maxBackoffMs?: number;
  staleAfterS?: number;
  /** Producer timestamp of the data, epoch s (server clock). */
  dataTime?: (d: T) => number | null;
  /** Server clock at response time, epoch s. */
  serverTime?: (d: T) => number | null;
  /** Wall clock, ms. */
  clock?: () => number;
  /** Defaults to the document's visibility when there is a document. */
  visibility?: VisibilitySource | null;
  random?: () => number;
  describeError?: (err: unknown) => string;
}

export const STALE_AFTER_S = 30;

export function documentVisibility(): VisibilitySource | null {
  if (typeof document === 'undefined') return null;
  return {
    hidden: () => document.visibilityState === 'hidden',
    subscribe: (fn) => {
      document.addEventListener('visibilitychange', fn);
      return () => document.removeEventListener('visibilitychange', fn);
    },
  };
}

export class Poller<T> {
  private state: PollState<T> = {
    data: null,
    status: 'idle',
    error: null,
    failures: 0,
    lastSuccessAt: null,
    clockOffsetS: 0,
    nextDelayMs: null,
  };
  private readonly listeners = new Set<() => void>();
  private timer: ReturnType<typeof setTimeout> | null = null;
  private ticker: ReturnType<typeof setInterval> | null = null;
  private ctrl: AbortController | null = null;
  private running = false;
  private seq = 0;
  private unsubVisibility: (() => void) | null = null;
  private readonly clock: () => number;
  private readonly visibility: VisibilitySource | null;

  constructor(private readonly opts: PollerOptions<T>) {
    this.clock = opts.clock ?? (() => Date.now());
    this.visibility = opts.visibility === undefined ? documentVisibility() : opts.visibility;
  }

  getState = (): PollState<T> => this.state;

  subscribe = (fn: () => void): (() => void) => {
    this.listeners.add(fn);
    return () => {
      this.listeners.delete(fn);
    };
  };

  /** Server-clock "now", epoch seconds (client clock corrected by the last known offset). */
  serverNow(): number {
    return this.clock() / 1000 + this.state.clockOffsetS;
  }

  /** Age of the current data in seconds (null without data / timestamp). */
  dataAgeS(): number | null {
    const d = this.state.data;
    if (d === null || !this.opts.dataTime) return null;
    const ts = this.opts.dataTime(d);
    return ts === null ? null : Math.max(0, this.serverNow() - ts);
  }

  start(): void {
    if (this.running) return;
    this.running = true;
    this.unsubVisibility = this.visibility?.subscribe(this.onVisibility) ?? null;
    this.ticker = setInterval(() => this.update({}), 1000);
    if (this.hidden()) this.update({});
    else void this.fetchNow();
  }

  stop(): void {
    if (!this.running) return;
    this.running = false;
    this.seq++;
    this.ctrl?.abort();
    this.ctrl = null;
    this.clearTimer();
    if (this.ticker) clearInterval(this.ticker);
    this.ticker = null;
    this.unsubVisibility?.();
    this.unsubVisibility = null;
    this.update({ nextDelayMs: null });
  }

  /** Fetch now (cancels the scheduled fetch). */
  refresh = (): void => {
    if (this.running && !this.hidden()) void this.fetchNow();
  };

  private hidden(): boolean {
    return this.visibility?.hidden() ?? false;
  }

  private readonly onVisibility = () => {
    if (!this.running) return;
    if (this.hidden()) {
      this.seq++;
      this.ctrl?.abort();
      this.ctrl = null;
      this.clearTimer();
      this.update({ nextDelayMs: null });
    } else void this.fetchNow();
  };

  private async fetchNow(): Promise<void> {
    this.clearTimer();
    this.ctrl?.abort();
    const ctrl = new AbortController();
    this.ctrl = ctrl;
    const seq = ++this.seq;
    this.update({ nextDelayMs: null });
    try {
      const data = await this.opts.fetcher(ctrl.signal);
      if (seq !== this.seq || !this.running) return;
      const srv = this.opts.serverTime?.(data) ?? null;
      const offset = srv !== null && Number.isFinite(srv) ? srv - this.clock() / 1000 : this.state.clockOffsetS;
      this.update({ data, failures: 0, error: null, lastSuccessAt: this.clock(), clockOffsetS: offset });
      if (this.opts.intervalMs > 0) this.schedule(this.opts.intervalMs);
    } catch (err) {
      if (seq !== this.seq || !this.running || ctrl.signal.aborted) return;
      const failures = this.state.failures + 1;
      this.update({ failures, error: this.opts.describeError?.(err) ?? 'Request failed' });
      this.schedule(this.backoffMs(failures));
    } finally {
      if (this.ctrl === ctrl) this.ctrl = null;
    }
  }

  /** interval × 2^failures, capped, ±20 % jitter so many tabs do not retry in lock-step. */
  backoffMs(failures: number): number {
    const base = this.opts.intervalMs > 0 ? this.opts.intervalMs : 2000;
    const max = this.opts.maxBackoffMs ?? 60_000;
    const d = Math.min(max, base * 2 ** Math.min(failures, 16));
    return Math.round(d * (0.8 + 0.4 * (this.opts.random ?? Math.random)()));
  }

  private schedule(ms: number) {
    if (!this.running || this.hidden()) return;
    this.clearTimer();
    this.timer = setTimeout(() => {
      this.timer = null;
      void this.fetchNow();
    }, ms);
    this.update({ nextDelayMs: ms });
  }

  private clearTimer() {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
  }

  private derive(s: PollState<T>): PollState<T>['status'] {
    if (!this.running) return 'idle';
    if (this.hidden()) return 'paused';
    if (s.data === null) return s.failures > 0 ? 'error' : 'loading';
    const staleAfter = this.opts.staleAfterS ?? STALE_AFTER_S;
    const age = this.dataAgeS();
    if (age !== null && age > staleAfter) return 'stale';
    // a periodic poller that has not succeeded for a while is stale (one-shot history fetches never age out)
    if (this.opts.intervalMs > 0 && s.lastSuccessAt !== null && this.clock() - s.lastSuccessAt > staleAfter * 1000) return 'stale';
    return 'live';
  }

  private update(patch: Partial<PollState<T>>) {
    const next = { ...this.state, ...patch };
    // dataAgeS() reads this.state: derive with the patched data in place
    const prev = this.state;
    this.state = next;
    next.status = this.derive(next);
    const changed =
      next.status !== prev.status ||
      next.data !== prev.data ||
      next.error !== prev.error ||
      next.failures !== prev.failures ||
      next.nextDelayMs !== prev.nextDelayMs ||
      next.lastSuccessAt !== prev.lastSuccessAt;
    if (!changed) {
      this.state = prev;
      return;
    }
    for (const fn of [...this.listeners]) {
      try {
        fn();
      } catch {
        // a misbehaving subscriber must not break polling
      }
    }
  }
}
