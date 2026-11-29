import { CalendarClock, CheckCheck, CircleCheck, Clock, Send, type LucideIcon } from 'lucide-react';
import { useId } from 'react';
import { fmtTime } from '@/pages/twin/format';
import { AUDIENCE_WORD, CHANNEL_ICON, CHANNEL_WORD, PROACTIVE_WORD } from '@/pages/twin/story/log/words';
import { isProactive } from '@/pages/twin/story/log/model';
import type { StoryEvent } from '@/story/contracts';
import { Card, Chip, cx, Icon } from '@/ui/primitives';
import { deliveryOf, deliveryWord, latestDelivered, type DeliveryState, type Surface } from './model';

const STATE_ICON: Readonly<Record<DeliveryState, LucideIcon>> = { upcoming: Clock, sent: Send, delivered: CircleCheck, acknowledged: CheckCheck };

function StateGlyph({ state }: { state: DeliveryState }) {
  return (
    <span className={cx('mt-0.5 shrink-0', state === 'acknowledged' ? 'text-accent' : 'text-text-mid')}>
      <Icon icon={STATE_ICON[state]} />
    </span>
  );
}

/** One notification channel: the latest message, a delivery chip and the delivery timeline over story time. */
export function SurfaceCard({ surface, events, t }: { surface: Surface; events: readonly StoryEvent[]; t: number }) {
  const id = useId();
  const latest = latestDelivered(surface, events, t);
  const note = latest?.event;
  const proactive = !!note && isProactive(note);
  return (
    <Card as="article" aria-labelledby={id} className="flex flex-col gap-3">
      <div className="flex items-start gap-2">
        <span className="mt-0.5 text-text-mid"><Icon icon={CHANNEL_ICON[surface.channel]} /></span>
        <div className="min-w-0 flex-1">
          <h4 id={id} className="text-title-sm text-text-hi">{CHANNEL_WORD[surface.channel]}</h4>
          <p className="text-caption text-text-dim">For the {AUDIENCE_WORD[surface.audience].toLowerCase()}</p>
        </div>
        {latest ? (
          <Chip>
            <Icon icon={STATE_ICON[latest.state]} className={latest.state === 'acknowledged' ? 'text-accent' : 'text-text-mid'} />
            {deliveryWord(latest)}
          </Chip>
        ) : (
          <Chip>
            <Icon icon={Clock} className="text-text-mid" />
            Nothing sent yet
          </Chip>
        )}
      </div>
      {note?.notify ? (
        <div className={cx('rounded-control border px-3 py-2.5', proactive ? 'border-accent-line bg-accent-subtle' : 'border-line-subtle bg-surface-2')}>
          {proactive && (
            <p className="mb-1.5 inline-flex items-center gap-1 rounded-control border border-accent-line bg-accent-subtle px-2 py-0.5 text-caption font-medium text-text-hi">
              <Icon icon={CalendarClock} /> {PROACTIVE_WORD}
            </p>
          )}
          <p className="text-body-sm font-medium text-text-hi">{note.notify.title}</p>
          <p className="mt-0.5 text-caption text-text-mid">{note.notify.body}</p>
        </div>
      ) : (
        <p className="text-body-sm text-text-mid">Nothing sent yet.</p>
      )}
      <ol aria-label={`${CHANNEL_WORD[surface.channel]} deliveries`} className="flex flex-col gap-1">
        {surface.items.map((e) => {
          const d = deliveryOf(e, events, t);
          return (
            <li key={e.id} className="flex items-start gap-2 text-caption">
              <span className="num shrink-0 text-data-sm text-text-dim">{fmtTime(e.t)}</span>
              <StateGlyph state={d.state} />
              <span className="min-w-0 flex-1 text-text-mid">
                {d.state === 'upcoming' ? 'Scheduled' : e.notify?.title} · <span className="text-text-hi">{deliveryWord(d)}</span>
              </span>
            </li>
          );
        })}
      </ol>
    </Card>
  );
}
