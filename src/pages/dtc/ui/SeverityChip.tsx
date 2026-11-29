import { TriangleAlert } from 'lucide-react';
import type { DtcSeverity } from '@/story/contracts';
import { cx, Icon } from '@/ui/primitives';
import { DTC_SEVERITY, NOT_SAFETY_WORD, SAFETY_WORD } from '../vocab';

/** Severity: glyph + word + tint, never colour alone. */
export function SeverityChip({ severity }: { severity: DtcSeverity }) {
  const look = DTC_SEVERITY[severity];
  return (
    <span className={cx('inline-flex min-h-5.5 items-center gap-1.5 rounded-control border px-2 py-0.5 text-caption font-medium text-text-hi', look.chip)}>
      <span aria-hidden="true" className={look.glyphClass}>
        {look.glyph}
      </span>
      {look.word}
    </span>
  );
}

/** Safety mark: a warning triangle and the word for safety-relevant codes; the plain words otherwise. */
export function SafetyMark({ safe }: { safe: boolean }) {
  return safe ? (
    <span className="inline-flex items-center gap-1">
      <Icon icon={TriangleAlert} className="text-state-alarm" />
      {SAFETY_WORD}
    </span>
  ) : (
    <span className="inline-flex items-center gap-1">{NOT_SAFETY_WORD}</span>
  );
}
