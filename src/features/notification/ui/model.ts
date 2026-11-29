/** Pure helpers of the notification detail panel: surfaces, delivery states and story card statuses. */
import { EOL, EOL_BUILD_ROWS, PA, RD } from '@/features/notification/constants';
import type { EventSource, StoryEvent, StoryTimeline, TwinStudy } from '@/story/contracts';
import { CHANNEL_ORDER, type NotifyAudience, type NotifyChannel } from '@/pages/twin/story/log/words';

export type DeliveryState = 'upcoming' | 'sent' | 'delivered' | 'acknowledged';
export const DELIVERY_S: Readonly<Record<NotifyChannel, number>> = { cluster: 0, app: 2, 'service-portal': 1, 'fleet-dashboard': 1, 'quality-team': 1 };
export const ACK_SOURCES: Readonly<Record<NotifyAudience, readonly EventSource[]>> = { driver: ['driver'], owner: ['driver'], technician: ['service'], 'fleet-operator': ['cloud'], 'quality-engineer': ['cloud'] };
export interface Delivery { readonly event: StoryEvent; readonly state: DeliveryState; readonly since: number; readonly ackBy: StoryEvent | null }
export interface Surface { readonly channel: NotifyChannel; readonly audience: NotifyAudience; readonly items: readonly StoryEvent[] }
export type TicketStatus = 'not-opened' | 'open' | 'parts-reserved' | 'booked';
export type BaselineStatus = 'recording' | 'sent' | 'sealed';
export type ForecastStatus = 'monitoring' | 'predicted' | 'booked';
export const TICKET_WORD: Readonly<Record<TicketStatus, string>> = { 'not-opened': 'Not opened yet', open: 'Open', 'parts-reserved': 'Parts reserved', booked: 'Booked' };
export const BASELINE_WORD: Readonly<Record<BaselineStatus, string>> = { recording: 'Recording', sent: 'Sent to the cloud', sealed: 'Sealed' };
export const FORECAST_WORD: Readonly<Record<ForecastStatus, string>> = { monitoring: 'Monitoring', predicted: 'Failure predicted', booked: 'Visit booked' };

const EPS = 1e-6;

export function eventByKey(tl: StoryTimeline, key: string): StoryEvent | null {
  return tl.events.find((e) => e.key === key) ?? null;
}

export function surfacesOf(events: readonly StoryEvent[]): Surface[] {
  const out: Surface[] = [];
  for (const channel of CHANNEL_ORDER) {
    const items = events.filter((e) => e.notify?.channel === channel);
    const first = items[0];
    if (first?.notify) out.push({ channel, audience: first.notify.audience, items });
  }
  return out;
}

export function deliveryOf(e: StoryEvent, events: readonly StoryEvent[], t: number): Delivery {
  const n = e.notify;
  if (!n || t < e.t - EPS) return { event: e, state: 'upcoming', since: e.t, ackBy: null };
  const acks = ACK_SOURCES[n.audience];
  const ack = events.find((a) => a.t >= e.t && a.t <= t + EPS && !!a.causedBy?.includes(e.id) && acks.includes(a.source)) ?? null;
  if (ack) return { event: e, state: 'acknowledged', since: ack.t, ackBy: ack };
  const at = e.t + DELIVERY_S[n.channel];
  if (t >= at - EPS) return { event: e, state: 'delivered', since: at, ackBy: null };
  return { event: e, state: 'sent', since: e.t, ackBy: null };
}

export function deliveryWord(d: Delivery): string {
  switch (d.state) {
    case 'upcoming':
      return 'Upcoming';
    case 'sent':
      return 'Sending';
    case 'delivered':
      return d.event.notify?.channel === 'cluster' ? 'Shown' : 'Delivered';
    case 'acknowledged':
      return 'Acknowledged';
  }
}

export function latestDelivered(s: Surface, events: readonly StoryEvent[], t: number): Delivery | null {
  let last: StoryEvent | null = null;
  for (const item of s.items) if (item.t <= t + EPS) last = item;
  return last ? deliveryOf(last, events, t) : null;
}

const timeOf = (tl: StoryTimeline, key: string): number => eventByKey(tl, key)?.t ?? Number.POSITIVE_INFINITY;

export function ticketStatus(tl: StoryTimeline, t: number): TicketStatus {
  if (t < timeOf(tl, RD.ticket) - EPS) return 'not-opened';
  if (t < timeOf(tl, RD.parts) - EPS) return 'open';
  if (t < timeOf(tl, RD.accept) - EPS) return 'parts-reserved';
  return 'booked';
}

export function baselineStatus(tl: StoryTimeline, t: number): BaselineStatus {
  if (t < timeOf(tl, EOL.record) - EPS) return 'recording';
  if (t < timeOf(tl, EOL.seal) - EPS) return 'sent';
  return 'sealed';
}

export function forecastStatus(tl: StoryTimeline, t: number): ForecastStatus {
  if (t < timeOf(tl, PA.predict) - EPS) return 'monitoring';
  if (t < timeOf(tl, PA.accept) - EPS) return 'predicted';
  return 'booked';
}

export function eolRecordRows(study: TwinStudy | undefined): { build: readonly { label: string; value: string }[]; components: readonly { label: string; value: string }[] } {
  if (!study) return { build: [], components: [] };
  return { build: study.context.slice(0, EOL_BUILD_ROWS), components: study.context.slice(EOL_BUILD_ROWS) };
}
