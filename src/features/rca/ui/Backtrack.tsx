/** System backtracking: the latest fault event and its causedBy chain, effect first, earliest cause last. */
import type { StoryEvent } from '@/story/contracts';
import { fmtTime } from '@/pages/twin/format';
import { SEVERITY_COLOR, SEVERITY_GLYPH, SEVERITY_WORD, SOURCE_WORD } from '@/pages/twin/story/vocab';
import { SubSection } from './SubSection';

export function Backtrack({ chain, onSeek }: { chain: readonly StoryEvent[]; onSeek: (t: number, eventId?: string | null) => void }) {
  if (chain.length < 2) return null;
  return (
    <SubSection name="backtrack" title="Backtracking: effect to cause">
      <ol className="ml-1.5 flex flex-col border-l border-line-strong pl-2">
        {chain.map((e, i) => {
          const role = i === 0 ? 'Effect' : i === chain.length - 1 ? 'Earliest cause' : SOURCE_WORD[e.source];
          return (
            <li key={e.id}>
              <button
                type="button"
                onClick={() => onSeek(e.t, e.id)}
                aria-label={`${role}: ${e.title}, ${SEVERITY_WORD[e.severity]}, at ${fmtTime(e.t)}. Seek there`}
                className="flex min-h-8 w-full items-start gap-2 rounded-control px-1 py-1 text-left transition-colors duration-(--dur-fast) hover:bg-surface-2"
              >
                <span aria-hidden="true" className="mt-0.5 shrink-0 text-caption" style={{ color: SEVERITY_COLOR[e.severity] }}>
                  {SEVERITY_GLYPH[e.severity]}
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block text-body-sm text-text-hi">{e.title}</span>
                  <span className="block text-caption text-text-dim">
                    {role} · {SEVERITY_WORD[e.severity]}
                  </span>
                </span>
                <span className="num shrink-0 text-data-sm text-text-dim">{fmtTime(e.t, false)}</span>
              </button>
            </li>
          );
        })}
      </ol>
    </SubSection>
  );
}
