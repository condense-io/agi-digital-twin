import type { LucideIcon } from 'lucide-react';

/**
 * Icon helper: wraps a lucide-react icon (import it by name so it tree-shakes) with the app defaults:
 * 16 or 20 px, stroke 1.75, `currentColor`, hidden from assistive tech (the label lives on the control).
 */
export function Icon({ icon: Glyph, size = 16, className }: { icon: LucideIcon; size?: 16 | 20; className?: string }) {
  return <Glyph size={size} strokeWidth={1.75} color="currentColor" aria-hidden="true" focusable="false" className={className} />;
}
