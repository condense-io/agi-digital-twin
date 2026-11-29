/**
 * The Edge–Cloud dock (bottom panel of the twin's centre column; the "Edge–cloud" tab on phones): the Edge lane,
 * the secured link with its hash-chained ledger, and the Cloud lane, with events flowing between them.
 * mode 'dock': fills the docked panel's height (lanes side by side); 'sheet': natural height, stacked (phones).
 * Must keep: the export name, the three sections with ids STORY_SECTIONS.edge /
 * .link / .cloud (the collapsed rail jumps to them), and an empty state in live mode.
 * PLACEHOLDER: three columns listing the latest events per lane and the ledger height.
 */
import { LANE_OF } from '@/story/contracts';
import { EdgeCloudChain } from '../panels/EdgeCloud';
import { useLiveInfo } from '../live';
import { shortHash } from '@/story/engine/ledger';
import { useStorySelector } from './hooks';
import { STORY_SECTIONS } from './types';
import { LANE_WORD } from './vocab';

export function EdgeCloudDock({ mode = 'dock' }: { mode?: 'dock' | 'sheet' }) {
  const events = useStorySelector((st, t) => st.player.eventsUpTo(t), 4);
  const blocks = useStorySelector((st, t) => st.player.ledgerUpTo(t), 4);
  const live = useLiveInfo();
  if (!events || !blocks)
    return live ? (
      <div className="h-full overflow-y-auto px-4 py-1"><EdgeCloudChain vehicleId={live.id} wide /></div>
    ) : (
      <p className="px-4 py-3 text-body-sm text-text-mid">The edge and cloud lanes play with scenarios. A live vehicle streams telemetry only.</p>
    );
  const lane = (l: 'edge' | 'cloud') => events.filter((e) => LANE_OF[e.source] === l).slice(-3).reverse();
  const head = blocks[blocks.length - 1]!;
  return (
    <div className={mode === 'dock' ? 'grid h-full min-h-0 grid-cols-[1fr_minmax(160px,0.6fr)_1fr] gap-px bg-line-subtle' : 'grid grid-cols-1 gap-px bg-line-subtle'}>
      {(['edge', 'link', 'cloud'] as const).map((col) => (
        <section key={col} aria-labelledby={STORY_SECTIONS[col]} className="min-h-0 overflow-y-auto bg-base px-4 py-3">
          <h3 id={STORY_SECTIONS[col]} tabIndex={-1} className="label-caps outline-none">
            {col === 'link' ? 'Secured link' : LANE_WORD[col]}
          </h3>
          {col === 'link' ? (
            <p className="mt-2 text-body-sm text-text-mid">
              Ledger height <span className="num text-text-hi">{head.index}</span> · head <span className="num">{shortHash(head.hash)}</span>
            </p>
          ) : (
            <ul className="mt-2 flex flex-col gap-1">
              {lane(col).map((e) => (
                <li key={e.id} className="text-body-sm text-text-hi">
                  {e.title}
                </li>
              ))}
            </ul>
          )}
        </section>
      ))}
    </div>
  );
}
