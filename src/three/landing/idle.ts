/**
 * Setup work in slices (audit M6): building the stage — car rigs, bakes, shader programs, their first draws —
 * is spread over many short tasks on idle time instead of one long task that would block scrolling and
 * input while the page is still settling. Every caller shares ONE queue, so slices from different parts of
 * the stage (the scene compile, the post-processing warm-up) never pile into the same task.
 */

type Idle = (cb: () => void, opts?: { timeout: number }) => number;

/** Resolves on the next idle period (or after `timeout` ms of none), always in a fresh task. */
export function nextIdle(timeout = 60): Promise<void> {
  return new Promise((resolve) => {
    const ric = (window as Window & { requestIdleCallback?: Idle }).requestIdleCallback;
    if (ric) ric(() => resolve(), { timeout });
    else setTimeout(resolve, 1);
  });
}

let tail: Promise<void> = Promise.resolve();

/**
 * Queue `steps` to run in order, one idle task at a time; cheap steps share a task while it stays under
 * `budget` ms. Resolves when the last one has run (or `alive()` turned false). Steps that throw are skipped.
 */
export function sliced(steps: readonly (() => void)[], alive: () => boolean = () => true, budget = 24): Promise<void> {
  const run = async () => {
    let i = 0;
    while (i < steps.length) {
      await nextIdle();
      if (!alive()) return;
      const t0 = performance.now();
      do {
        try {
          steps[i]!();
        } catch {
          /* a failed warm-up step only costs a hitch later */
        }
        i++;
      } while (i < steps.length && performance.now() - t0 < budget);
    }
  };
  const done = tail.then(run);
  tail = done.catch(() => undefined);
  return done;
}

/** Resolves once the queue is empty, including work other callers queue meanwhile. */
export async function drained(): Promise<void> {
  let seen: Promise<void>;
  do {
    seen = tail;
    await seen;
  } while (seen !== tail);
}
