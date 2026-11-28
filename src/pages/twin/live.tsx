/**
 * Live mode (/twin?live=<id>): the twin follows a live fleet vehicle through createLiveSim. This module gives the
 * UI what it needs to make that first-class: whether the controller is live, its feed status and the age of
 * the newest sample (stale / offline states), the "Live · V014" source chip, and the router hook that keys
 * the page on the vehicle id (a different vehicle = a fresh controller).
 */
import { useRouterState } from '@tanstack/react-router';
import type { SimController } from '@/core/contracts';
import type { PollStatus } from '@/data/live/poll';
import { isLiveVehicleId } from '@/sim';
import { cx } from '@/ui/primitives/cx';
import { StateIcon } from '@/ui/StateIcon';
import type { Health } from '@/core/contracts';
import { useSimSelector } from './simHooks';

/** The live controller's extra surface (src/sim/liveSim.ts LiveSimController), read structurally. */
interface LiveLike {
  readonly vehicleId: string;
  readonly status: PollStatus;
  readonly sampleCount: number;
  goLive(): void;
}

export function asLive(sim: SimController | null): (SimController & LiveLike) | null {
  return sim && typeof (sim as Partial<LiveLike>).vehicleId === 'string' && 'status' in sim ? (sim as SimController & LiveLike) : null;
}

/** ?live=<id> from the router (validated against the vehicle-id pattern), so navigating between vehicles remounts the page. */
export function useLiveParam(): string | null {
  const search = useRouterState({ select: (s) => s.location.searchStr });
  const v = new URLSearchParams(search).get('live');
  return v && isLiveVehicleId(v) ? v : null;
}

export type LiveState = 'live' | 'stale' | 'offline' | 'connecting' | 'paused';

export interface LiveInfo {
  id: string;
  state: LiveState;
  /** seconds since the newest sample (null before the first one) */
  ageS: number | null;
  samples: number;
}

const STATE_OF: Record<PollStatus, LiveState> = { live: 'live', stale: 'stale', error: 'offline', loading: 'connecting', idle: 'connecting', paused: 'paused' };

/** Samples arrive about every 9 s: beyond 30 s without one the feed counts as stale, whatever the poller says. */
export const LIVE_STALE_S = 30;

/** Live feed status at 1 Hz (null for synthetic scenarios). */
export function useLiveInfo(): LiveInfo | null {
  return useSimSelector(
    (sim) => {
      const live = asLive(sim);
      if (!live) return null;
      const edge = live.scenarios[0]?.durationS ?? 0;
      const ageS = live.sampleCount > 0 ? Math.max(0, Math.round(live.duration - edge)) : null;
      let state = STATE_OF[live.status];
      if (state === 'live' && ageS !== null && ageS > LIVE_STALE_S) state = 'stale';
      return { id: live.vehicleId, state, ageS, samples: live.sampleCount };
    },
    1,
    (a, b) => a === b || (!!a && !!b && a.id === b.id && a.state === b.state && a.ageS === b.ageS && a.samples === b.samples),
  );
}

const VIEW: Record<LiveState, { word: string; health: Health; tone: string }> = {
  live: { word: 'Live', health: 'NORMAL', tone: 'border-state-normal/55 bg-state-normal-subtle' },
  stale: { word: 'Stale', health: 'STALE', tone: 'border-state-stale/55 bg-state-stale-subtle' },
  offline: { word: 'Offline', health: 'ALARM', tone: 'border-state-alarm/55 bg-state-alarm-subtle' },
  connecting: { word: 'Connecting', health: 'NO_DATA', tone: 'border-line-strong bg-surface-2' },
  paused: { word: 'Paused', health: 'NO_DATA', tone: 'border-line-strong bg-surface-2' },
};

/** One sentence on the feed, for tooltips, the stage notice and screen readers. */
export function liveSentence(info: LiveInfo): string {
  const age = info.ageS === null ? '' : `Newest sample ${info.ageS} s old.`;
  switch (info.state) {
    case 'live':
      return `Following ${info.id} live. ${age}`.trim();
    case 'stale':
      return `${info.id}: no new sample for ${info.ageS ?? '—'} s. The view holds the last state and the model keeps predicting.`;
    case 'offline':
      return `${info.id}: the live feed is unreachable; retrying. The view shows the last state received.`;
    case 'paused':
      return `${info.id}: updates paused while the tab is hidden.`;
    default:
      return `Connecting to ${info.id}…`;
  }
}

/** "● Live · V014" — the source chip; stale and offline say so in words (with the sample age). */
export function LiveSourceChip({ info, className }: { info: LiveInfo; className?: string }) {
  const v = VIEW[info.state];
  return (
    <span
      className={cx('inline-flex h-6 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-control border px-2 text-caption font-medium text-text-hi', v.tone, className)}
    >
      <StateIcon health={v.health} size={11} />
      <span>{v.word}</span>
      <span aria-hidden="true" className="text-text-dim">
        ·
      </span>
      <span className="num text-data-sm">{info.id}</span>
      {info.state === 'stale' && info.ageS !== null && <span className="num text-data-sm text-text-mid">{info.ageS}&nbsp;s</span>}
      <span className="sr-only">. {liveSentence(info)}</span>
    </span>
  );
}
