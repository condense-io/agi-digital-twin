import type { KeyboardEvent } from 'react';
import { Link } from '@tanstack/react-router';
import { SearchX } from 'lucide-react';
import type { DtcEntry } from '@/story/contracts';
import { PARTS } from '@/story/parts';
import { EmptyState, Icon } from '@/ui/primitives';
import { closeMatches, groupBySubsystem, type RankedCode, type TextMatch } from '../search';
import { DRIVABILITY_WORD } from '../vocab';
import { SafetyMark, SeverityChip } from './SeverityChip';

/** Results status line (also announced politely by the page). */
export function resultsStatus(query: string, count: number, total: number): string {
  const q = query.trim();
  if (!q) return `${total} codes`;
  if (count === 0) return `No codes match “${q}”`;
  return count === 1 ? `1 code matches “${q}”` : `${count} codes match “${q}”`;
}

function Marked({ text, match, field }: { text: string; match: TextMatch | null; field: TextMatch['field'] }) {
  if (!match || match.field !== field || match.end <= match.start) return <>{text}</>;
  return (
    <>
      {text.slice(0, match.start)}
      <mark className="q-dtclib-mark">{text.slice(match.start, match.end)}</mark>
      {text.slice(match.end)}
    </>
  );
}

export function CloseMatchLinks({ items, onPicked }: { items: readonly DtcEntry[]; onPicked?: (code: string) => void }) {
  if (items.length === 0) return null;
  return (
    <div className="mt-2 w-full px-4 text-left">
      <p className="label-caps pb-2">Close matches</p>
      <ul className="space-y-2">
        {items.map((d) => (
          <li key={d.code}>
            <Link to="/dtc" search={{ code: d.code }} onClick={() => onPicked?.(d.code)} className="flex flex-wrap items-baseline gap-x-3 text-body-sm text-accent hover:text-accent-hover">
              <span className="num text-data-sm">{d.code}</span>
              <span>{d.title}</span>
            </Link>
          </li>
        ))}
      </ul>
    </div>
  );
}

/** The Codes panel body: status, then results grouped by subsystem (or an empty state with close matches). */
export function CodeList({
  query,
  ranked,
  total,
  onPicked,
  onExitTop,
}: {
  query: string;
  ranked: readonly RankedCode[];
  total: number;
  onPicked: (code: string) => void;
  onExitTop: () => void;
}) {
  const groups = groupBySubsystem(ranked);
  const rowKeys = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp' && e.key !== 'Home' && e.key !== 'End') return;
    const rows = Array.from(e.currentTarget.querySelectorAll<HTMLElement>('[data-dtclib-row]'));
    const i = rows.indexOf(document.activeElement as HTMLElement);
    if (i < 0) return;
    e.preventDefault();
    if (e.key === 'ArrowUp' && i === 0) {
      onExitTop();
      return;
    }
    const n = e.key === 'Home' ? 0 : e.key === 'End' ? rows.length - 1 : Math.min(rows.length - 1, Math.max(0, i + (e.key === 'ArrowDown' ? 1 : -1)));
    rows[n]?.focus();
  };
  return (
    <div>
      <p id="dtclib-results-status" tabIndex={-1} className="px-4 pt-4 text-caption text-text-dim">
        {resultsStatus(query, ranked.length, total)}
      </p>
      <div id="dtclib-results" onKeyDown={rowKeys}>
        {ranked.length === 0 ? (
          <EmptyState icon={<Icon icon={SearchX} size={20} />} title={`No codes match “${query.trim()}”`}>
            Try a code such as P0A80, or a word such as contactor or 12 V.
          </EmptyState>
        ) : null}
        {ranked.length === 0 ? <CloseMatchLinks items={closeMatches(query)} onPicked={onPicked} /> : null}
        {groups.map((g) => {
          const hid = `dtclib-group-${g.subsystem}`;
          return (
            <section key={g.subsystem} aria-labelledby={hid}>
              <h3 id={hid} className="label-caps flex items-baseline justify-between gap-2 px-4 pb-2 pt-4">
                <span>{g.label}</span>
                <span className="num text-data-xs text-text-dim">{g.items.length}</span>
              </h3>
              <ul>
                {g.items.map((r) => {
                  const d = r.entry;
                  return (
                    <li key={d.code}>
                      <Link
                        to="/dtc"
                        search={{ code: d.code }}
                        activeOptions={{ exact: true, includeSearch: true }}
                        data-dtclib-row
                        className="q-dtclib-row flex w-full flex-col gap-1 px-4 py-3 text-left transition-colors duration-(--dur-fast) hover:bg-surface-2"
                        onClick={() => onPicked(d.code)}
                      >
                        <span className="flex flex-wrap items-center gap-2">
                          <span className="num text-data text-text-hi">
                            <Marked text={d.code} match={r.match} field="code" />
                          </span>
                          <SeverityChip severity={d.severity} />
                        </span>
                        <span className="text-body-sm text-text-hi">
                          <Marked text={d.title} match={r.match} field="title" />
                        </span>
                        <span className="flex flex-wrap items-center gap-x-1 text-caption text-text-mid">
                          {d.safety ? (
                            <>
                              <SafetyMark safe />
                              <span aria-hidden="true">·</span>
                            </>
                          ) : null}
                          {DRIVABILITY_WORD[d.drivability]} · {PARTS[d.part].name}
                        </span>
                      </Link>
                    </li>
                  );
                })}
              </ul>
            </section>
          );
        })}
      </div>
    </div>
  );
}

