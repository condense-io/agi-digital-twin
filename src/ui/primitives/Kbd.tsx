import type { ReactNode } from 'react';

/** Keyboard key: mono 11 px on surface-2 with a 4 px radius. */
export function Kbd({ children }: { children: ReactNode }) {
  return (
    <kbd className="num inline-flex h-4.5 min-w-4.5 items-center justify-center rounded border border-line-strong bg-surface-2 px-1 text-data-xs text-text-mid">
      {children}
    </kbd>
  );
}
