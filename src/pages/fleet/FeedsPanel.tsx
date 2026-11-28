import type { ReactNode } from 'react';
import { Section } from '@/ui/panels';

export interface DataNote {
  id: string;
  text: ReactNode;
  tone: 'issue' | 'info';
}

/** Known producer data-quality issues and unit notes, with the "count known issues" switch. */
export function DataNotes({ notes, includeKnown, onIncludeKnown, id = 'fleet-sec-quality' }: { notes: readonly DataNote[]; includeKnown: boolean; onIncludeKnown: (v: boolean) => void; id?: string }) {
  return (
    <Section id={id} title="Data quality">
      <ul className="flex flex-col gap-2 px-4 pb-2 text-body-sm">
        {notes.map((n) => (
          <li key={n.id} className="flex gap-2">
            <span aria-hidden="true" className={n.tone === 'issue' ? 'text-state-pending' : 'text-text-dim'}>
              {n.tone === 'issue' ? '⚑' : 'ⓘ'}
            </span>
            <span className={n.tone === 'issue' ? 'text-text-hi' : 'text-text-mid'}>{n.text}</span>
          </li>
        ))}
      </ul>
      <label className="mx-4 mb-3 flex cursor-pointer items-start gap-2 text-body-sm text-text-mid">
        <input type="checkbox" className="mt-0.5 size-4 accent-[var(--color-accent)]" checked={includeKnown} onChange={(e) => onIncludeKnown(e.target.checked)} />
        <span>Count known data issues in map colours and health</span>
      </label>
    </Section>
  );
}
