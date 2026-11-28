/**
 * Per-viewer layout memory in localStorage. Every access is wrapped: private windows, blocked storage and quota
 * errors simply mean "nothing remembered", never a crash. Keys are versioned so a layout change can drop old data.
 */
export const LAYOUT_PREFIX = 'quantara.layout.v1.';

export function readStored(key: string): unknown {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return null;
    const raw = window.localStorage.getItem(LAYOUT_PREFIX + key);
    return raw === null ? null : (JSON.parse(raw) as unknown);
  } catch {
    return null;
  }
}

export function writeStored(key: string, value: unknown): void {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return;
    window.localStorage.setItem(LAYOUT_PREFIX + key, JSON.stringify(value));
  } catch {
    // storage unavailable or full: the layout just is not remembered
  }
}
