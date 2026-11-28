/** Next index for roving-focus keys in a list of `n` items (wraps; Home / End jump); null when the key is not a navigation key. */
export function rovingIndex(key: string, idx: number, n: number, vertical = false): number | null {
  if (key === 'ArrowRight' || (vertical && key === 'ArrowDown')) return (idx + 1) % n;
  if (key === 'ArrowLeft' || (vertical && key === 'ArrowUp')) return (idx - 1 + n) % n;
  if (key === 'Home') return 0;
  if (key === 'End') return n - 1;
  return null;
}
