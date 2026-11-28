/** Run `cb` once the browser has painted and is idle (or after `timeout` ms at the latest). Returns a canceller. */
export function afterFirstPaint(cb: () => void, timeout = 1200): () => void {
  let raf = 0;
  let timer = 0;
  let idle = 0;
  let done = false;
  const run = () => {
    if (done) return;
    done = true;
    cb();
  };
  // rAF fires just before the next paint; the task queued from it runs just after that paint.
  raf = requestAnimationFrame(() => {
    timer = window.setTimeout(() => {
      if (typeof window.requestIdleCallback === 'function') idle = window.requestIdleCallback(run, { timeout });
      else timer = window.setTimeout(run, 16);
    }, 0);
  });
  return () => {
    done = true;
    cancelAnimationFrame(raf);
    clearTimeout(timer);
    if (idle && typeof window.cancelIdleCallback === 'function') window.cancelIdleCallback(idle);
  };
}

interface NetworkInformationLike {
  saveData?: boolean;
  effectiveType?: string;
}

/** WebGL2 present, and the user has not asked to save data on a slow link: then the 3D stage is worth loading. */
export function shouldLoad3D(): boolean {
  if (typeof window === 'undefined' || typeof WebGL2RenderingContext === 'undefined') return false;
  const conn = (navigator as Navigator & { connection?: NetworkInformationLike }).connection;
  if (conn?.saveData) return false;
  if (conn?.effectiveType === 'slow-2g' || conn?.effectiveType === '2g') return false;
  return true;
}

export const mq = {
  reducedMotion: '(prefers-reduced-motion: reduce)',
  /** Matches Tailwind's `lg` breakpoint: below it the car is framed above the copy. */
  narrow: '(max-width: 1023.98px)',
} as const;
