/**
 * Notification: the category detail panel (Inspector › first section on /twin).
 * Lazy-loaded by src/pages/twin/story/CategoryDetail.tsx; must stay a default export with CategoryDetailProps.
 * Shows where the scenario's notifications land and when each is delivered, plus one story-specific card.
 */
import { useStoryTime } from '@/pages/twin/story/hooks';
import type { CategoryDetailProps } from '@/pages/twin/story/types';
import { NOTIFY_STORY } from '../constants';
import { BaselineCard } from './BaselineCard';
import { ForecastCard } from './ForecastCard';
import { surfacesOf } from './model';
import { ServiceTicketCard } from './ServiceTicketCard';
import { SurfaceCard } from './SurfaceCard';

export default function NotificationDetail({ story }: CategoryDetailProps) {
  const t = useStoryTime(4);
  const { timeline, def } = story;
  const surfaces = surfacesOf(timeline.events);
  return (
    <div className="pb-2">
      <p className="px-4 text-caption text-text-dim">Where this scenario&apos;s notifications land and when each one is delivered. Synthetic data.</p>
      <p className="mt-4 px-4 label-caps">Surfaces</p>
      {surfaces.length === 0 ? (
        <p className="px-4 text-body-sm text-text-mid">This scenario sends no notifications.</p>
      ) : (
        <div className="mt-2 grid grid-cols-1 gap-3 px-4 @lg:grid-cols-2 @3xl:grid-cols-3">
          {surfaces.map((s) => (
            <SurfaceCard key={s.channel} surface={s} events={timeline.events} t={t} />
          ))}
        </div>
      )}
      <div className="mt-4 px-4">
        {def.id === NOTIFY_STORY.remote && <ServiceTicketCard story={story} t={t} />}
        {def.id === NOTIFY_STORY.eol && <BaselineCard story={story} t={t} />}
        {def.id === NOTIFY_STORY.proactive && <ForecastCard story={story} t={t} />}
      </div>
    </div>
  );
}
