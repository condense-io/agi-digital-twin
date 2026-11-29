import { Ticket } from 'lucide-react';
import { Link } from '@tanstack/react-router';
import { useId } from 'react';
import { RD } from '@/features/notification/constants';
import { fmt, fmtTime } from '@/pages/twin/format';
import { DtcLink } from '@/pages/twin/story/log/LogRow';
import { dtcInfo } from '@/story/dtc';
import { edgeCaptureId, SCENE_REAL_WINDOW_MIN, SCENE_WINDOW_S, sceneStore } from '@/story/scenes';
import type { StoryHandle } from '@/story/storySim';
import { buttonClass, Card, Chip, Icon } from '@/ui/primitives';
import { eventByKey, ticketStatus, TICKET_WORD } from './model';

const FAULT = 'P0A93';
const NBSP = ' ';

/** The flagship's service ticket as the technician sees it: fault, scene, freeze frame, ranked causes and parts. */
export function ServiceTicketCard({ story, t }: { story: StoryHandle; t: number }) {
  const id = useId();
  const { timeline, def, player } = story;
  const status = ticketStatus(timeline, t);
  const info = dtcInfo(FAULT);
  const capture = eventByKey(timeline, RD.capture);
  const captured = !!capture && t >= capture.t - 1e-6;
  const reserved = (() => {
    const e = eventByKey(timeline, RD.parts);
    return !!e && t >= e.t - 1e-6;
  })();
  const rca = player.rcaAt(t);
  const open = status !== 'not-opened';
  const sceneId = capture ? edgeCaptureId(def.id, timeline.seed, capture.seq) : null;
  const stored = sceneId ? sceneStore().get(sceneId) : null;
  const windowMin = Math.round(((capture?.capture?.windowS ?? SCENE_WINDOW_S) as number) / 60);
  return (
    <Card as="article" aria-labelledby={id} className="flex flex-col gap-3">
      <div className="flex items-start gap-2">
        <span className="mt-0.5 text-text-mid"><Icon icon={Ticket} /></span>
        <div className="min-w-0 flex-1">
          <h4 id={id} className="text-title-sm text-text-hi">Service ticket</h4>
          {timeline.payload.rca?.cloudCase?.id && <p className="num text-data-sm text-text-mid">{timeline.payload.rca.cloudCase.id}</p>}
        </div>
        <Chip>{TICKET_WORD[status]}</Chip>
      </div>
      {!open ? (
        <p className="text-body-sm text-text-mid">The ticket opens once the cloud has ranked the causes.</p>
      ) : (
        <>
          <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-1.5 text-body-sm">
            <dt className="text-caption text-text-dim">Vehicle</dt>
            <dd className="text-text-hi"><span className="num">{timeline.vehicleId}</span></dd>
            <dt className="text-caption text-text-dim">Fault</dt>
            <dd className="text-text-hi"><DtcLink code={FAULT} /> {info?.title}</dd>
            <dt className="text-caption text-text-dim">Labour</dt>
            <dd className="text-text-hi"><span className="num">{`${fmt(info?.labourH ?? 0, 1)}${NBSP}h`}</span></dd>
            <dt className="text-caption text-text-dim">Scene</dt>
            <dd className="text-text-hi">
              {captured && capture ? (
                <>
                  <span>{`Last ${SCENE_REAL_WINDOW_MIN} min, simulated as ${windowMin} min. Stored at ${fmtTime(capture.t)}.`}</span>
                  <br />
                  {stored ? (
                    <Link to="/service" search={{ scene: stored.id }} className={buttonClass('ghost', 'sm', '-ml-2')}>Open in the Service Center</Link>
                  ) : (
                    <Link to="/service" className={buttonClass('ghost', 'sm', '-ml-2')}>Open the Service Center</Link>
                  )}
                </>
              ) : (
                'Stored when the edge confirms the fault.'
              )}
            </dd>
          </dl>
          <div>
            <p className="label-caps">Freeze frame</p>
            {rca ? (
              <dl className="mt-1.5 grid grid-cols-[minmax(0,1fr)_auto] gap-x-3 gap-y-1 text-body-sm">
                {rca.freezeFrame.values.map((v) => (
                  <div key={v.channel} className="contents">
                    <dt className="text-text-mid">{v.label}</dt>
                    <dd className="num text-right text-text-hi">{`${fmt(v.value, 1)}${NBSP}${v.unit}`}</dd>
                  </div>
                ))}
              </dl>
            ) : (
              <p className="mt-1.5 text-body-sm text-text-mid">Arrives with the cloud diagnosis.</p>
            )}
          </div>
          {rca && (
            <div>
              <p className="label-caps">Ranked causes</p>
              <ol className="mt-1.5 flex flex-col gap-2">
                {rca.causes.map((c) => (
                  <li key={c.id} className="text-body-sm text-text-hi">
                    <span className="num">{`${Math.round(c.probability * 100)}${NBSP}%`}</span> {c.title}
                    <div className="mt-1 h-1 rounded-full bg-surface-3"><div className="h-1 rounded-full bg-accent" style={{ width: `${c.probability * 100}%` }} /></div>
                  </li>
                ))}
              </ol>
            </div>
          )}
          {info && info.partsToPrepare.length > 0 && (
            <div>
              <p className="label-caps">Parts to prepare</p>
              <ul className="mt-1.5 flex flex-col gap-1">
                {info.partsToPrepare.map((p) => (
                  <li key={p} className="flex items-start justify-between gap-3 text-body-sm text-text-hi">
                    <span className="min-w-0">{p}</span>
                    <span className={reserved ? 'text-caption text-text-hi' : 'text-caption text-text-dim'}>{reserved ? 'Reserved' : 'To reserve'}</span>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </>
      )}
    </Card>
  );
}
