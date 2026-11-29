import { describe, expect, it } from 'vitest';
import { lvTrend, NOTIFY_STORY, EOL, PA, RD } from '@/features/notification/constants';
import category from '@/features/notification';
import { baselineStatus, deliveryOf, deliveryWord, eolRecordRows, eventByKey, forecastStatus, surfacesOf, ticketStatus } from '@/features/notification/ui/model';
import { compileStory } from '@/story/engine/compose';
import type { StoryDef, StoryEvent, StoryTimeline } from '@/story/contracts';

const def = (id: string): StoryDef => {
  const d = category.scenarios.find((s) => s.id === id);
  if (!d) throw new Error(id);
  return d;
};
const tl = (id: string): StoryTimeline => compileStory(def(id), 1);
const rd = tl(NOTIFY_STORY.remote);
const key = (t: StoryTimeline, k: string): StoryEvent => {
  const e = eventByKey(t, k);
  if (!e) throw new Error(k);
  return e;
};

describe('notification detail model', () => {
  it('surfacesOf lists the flagship channels in fixed order', () => {
    expect(surfacesOf(rd.events).map((s) => s.channel)).toEqual(['cluster', 'app', 'service-portal', 'quality-team']);
  });

  it('deliveryOf moves from upcoming to sent to delivered', () => {
    const b = key(rd, RD.booking);
    expect(deliveryOf(b, rd.events, 157).state).toBe('upcoming');
    expect(deliveryOf(b, rd.events, 158.5).state).toBe('sent');
    expect(deliveryOf(b, rd.events, 160.5).state).toBe('delivered');
  });

  it('deliveryOf is acknowledged by a causedBy event from the audience side', () => {
    const b = key(rd, RD.booking);
    const a = deliveryOf(b, rd.events, 172);
    expect(a.state).toBe('acknowledged');
    expect(a.since).toBe(172);
    expect(deliveryOf(key(rd, RD.ticket), rd.events, 152).state).toBe('acknowledged');
  });

  it('the cluster is shown at once', () => {
    const d = deliveryOf(key(rd, RD.cluster), rd.events, 127);
    expect(d.state).toBe('delivered');
    expect(deliveryWord(d)).toBe('Shown');
  });

  it('ticketStatus over time', () => {
    expect([145, 146, 152, 172].map((t) => ticketStatus(rd, t))).toEqual(['not-opened', 'open', 'parts-reserved', 'booked']);
  });

  it('baselineStatus over time', () => {
    const eol = tl(NOTIFY_STORY.eol);
    expect([85, 86, 98].map((t) => baselineStatus(eol, t))).toEqual(['recording', 'sent', 'sealed']);
    expect(eventByKey(eol, EOL.seal)?.t).toBe(98);
  });

  it('forecastStatus over time', () => {
    const pa = tl(NOTIFY_STORY.proactive);
    expect([29, 30, 100].map((t) => forecastStatus(pa, t))).toEqual(['monitoring', 'predicted', 'booked']);
    expect(eventByKey(pa, PA.predict)?.t).toBe(30);
  });

  it('lvTrend has 31 points from 12.68 V to 12.24 V and stays in range', () => {
    const pts = lvTrend();
    expect(pts).toHaveLength(31);
    expect(pts[0]).toMatchObject({ day: -30, vehicle: 12.68 });
    expect(pts[30]).toMatchObject({ day: 0, vehicle: 12.24 });
    for (const p of pts) {
      expect(p.vehicle).toBeGreaterThanOrEqual(12.2);
      expect(p.vehicle).toBeLessThanOrEqual(12.72);
      expect(p.batch).toBeGreaterThanOrEqual(12.58);
      expect(p.batch).toBeLessThanOrEqual(12.66);
    }
  });

  it('eolRecordRows splits 6 build rows from 11 components', () => {
    const r = eolRecordRows(tl(NOTIFY_STORY.eol).payload.study);
    expect(r.build).toHaveLength(6);
    expect(r.components).toHaveLength(11);
    expect(eolRecordRows(undefined)).toEqual({ build: [], components: [] });
  });
});
