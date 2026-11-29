import { cx } from '@/ui/primitives';
import type { Look } from './vocab';

/** Glyph + word chip: colour sits on the glyph, the word is always shown. */
export function StatusChip({ look, label }: { look: Look; label?: string }) {
  return (
    <span className={cx('inline-flex min-h-5.5 max-w-full shrink-0 items-center gap-1.5 rounded-control border px-2 py-0.5 text-caption font-medium text-text-hi', look.chip)}>
      <span aria-hidden="true" style={{ color: look.color }}>
        {look.glyph}
      </span>
      <span>{label ?? look.word}</span>
    </span>
  );
}
