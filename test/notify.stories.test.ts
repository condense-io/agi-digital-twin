import { describe, expect, it } from 'vitest';
import category from '@/features/notification';
import { NOTIFY_STORY, PROACTIVE_KEY_PREFIX } from '@/features/notification/constants';
import type { StoryDef, StoryEvent, StoryTimeline } from '@/story/contracts';
import { compileStory } from '@/story/engine/compose';
import { StoryPlayer } from '@/story/engine/player';
import { validateStory } from '@/story/engine/validate';

const def = (id: string): StoryDef => {
  const d = category.scenarios.find((s) => s.id === id);
  if (!d) throw new Error(id);
  return d;
};
const byKey = (tl: StoryTimeline, key: string): StoryEvent => {
  const e = tl.events.find((x) => x.key === key);
  if (!e) throw new Error(key);
  return e;
};
const blocks = (tl: StoryTimeline) => tl.ledger.map((b) => ({ index: b.index, t: b.t, dir: b.dir, payload: b.payload, event: tl.events.find((e) => e.id === b.eventId)?.key ?? null }));

describe('notification stories', () => {
  it('the notification module lists the three scenarios, flagship first', () => {
    expect(category.id).toBe('notification');
    expect(category.scenarios.map((s) => s.id)).toEqual([NOTIFY_STORY.remote, NOTIFY_STORY.eol, NOTIFY_STORY.proactive]);
  });

  it('every notification story is valid for seeds 1, 7, 42 and 99 and deterministic', () => {
    for (const d of category.scenarios) {
      for (const seed of [1, 7, 42, 99]) expect(validateStory(d, seed), `${d.id} seed ${seed}`).toEqual([]);
      expect(JSON.stringify(compileStory(d, 7))).toBe(JSON.stringify(compileStory(d, 7)));
    }
  });

  it('remote diagnostics: capture, service-portal and owner-app notifications, ledger blocks', () => {
    const tl = compileStory(def(NOTIFY_STORY.remote), 1);
    expect(tl.events).toHaveLength(18);
    const cap = byKey(tl, 'capture');
    expect(cap.t).toBe(128);
    expect(cap.seq).toBe(6);
    expect(cap.capture?.label).toBe('P0A93 inverter cooling, city run');
    const channels = tl.events.flatMap((e) => (e.notify ? [e.notify.channel] : []));
    expect(channels).toContain('service-portal');
    expect(channels).toContain('app');
    expect(tl.ledger).toHaveLength(5);
    expect(blocks(tl).map((b) => [b.index, b.event])).toEqual([[0, null], [1, 'capture'], [2, 'ff-up'], [3, 'scene-up'], [4, 'route']]);
  });

  it('remote diagnostics: rca ranks pump flow first and carries the ticket id', () => {
    const tl = compileStory(def(NOTIFY_STORY.remote), 1);
    const rca = tl.payload.rca;
    expect(rca?.causes[0]?.id).toBe('c-pump');
    const ps = rca?.causes.map((c) => c.probability) ?? [];
    expect([...ps].sort((a, b) => b - a)).toEqual(ps);
    expect(ps.reduce((a, b) => a + b, 0)).toBeCloseTo(1, 9);
    const id = rca?.cloudCase?.id ?? '';
    expect(id).toMatch(/^SC-\d{4}$/);
    expect(byKey(tl, 'ticket').detail).toContain(id);
  });

  it('remote diagnostics: inverter alarm, amber motor lamp and derate cap', () => {
    const p = new StoryPlayer(compileStory(def(NOTIFY_STORY.remote), 1));
    expect(p.healthAt('inv.temp', 130)?.health).toBe('ALARM');
    expect(p.lampAt('MOT', 130)).toBe('YELLOW');
    expect(p.signalAt('battery.powerKw', 130)).toBe(12);
    expect(p.signalAt('inv.temp', 124)).toBe(22);
  });

  it('end-of-line: manifest committed, rulebook personalised, baseline sealed', () => {
    const tl = compileStory(def(NOTIFY_STORY.eol), 1);
    expect(tl.events).toHaveLength(16);
    const p = new StoryPlayer(tl);
    expect(p.rulebookAt(90).version).toBe('4.2.0');
    expect(p.rulebookAt(95).version).toBe('4.2.1');
    expect(p.rulebookAt(90).rules.some((r) => r.id === 'E-LV-03')).toBe(false);
    expect(p.rulebookAt(95).rules.some((r) => r.id === 'E-LV-03')).toBe(true);
    expect(p.rulebookAt(95).rules.find((r) => r.id === 'E-CELL-01')?.version).toBe(2);
    expect(blocks(tl).map((b) => [b.index, b.event, b.t])).toEqual([[0, null, 0], [1, 'manifest', 3], [2, 'record', 86], [3, 'rules', 94], [4, 'seal', 98]]);
    const study = tl.payload.study;
    expect(study?.kind).toBe('baseline');
    expect(study?.context).toHaveLength(17);
    for (const row of study?.context.slice(6) ?? []) expect(row.value).toMatch(/^[A-Z]{2}-2648-\d{5} · HW [ABC][1-4] · SW [\d.]+ · CAL-[A-Z]{2}-\d{3}$/);
  });

  it('end-of-line: serials are stable per seed and differ between seeds', () => {
    const a1 = compileStory(def(NOTIFY_STORY.eol), 1).payload.study?.context;
    const a2 = compileStory(def(NOTIFY_STORY.eol), 1).payload.study?.context;
    const b = compileStory(def(NOTIFY_STORY.eol), 2).payload.study?.context;
    expect(a1).toEqual(a2);
    expect(b).not.toEqual(a1);
  });

  it('proactive alert: E-LV-03 ships in the rulebook and fires at wake-up', () => {
    const tl = compileStory(def(NOTIFY_STORY.proactive), 1);
    expect(tl.rulebook.initial.rules.some((r) => r.id === 'E-LV-03')).toBe(true);
    const dip = byKey(tl, 'dip');
    expect(dip.t).toBe(0.8);
    expect(dip.rule?.id).toBe('E-LV-03');
    const p = new StoryPlayer(tl);
    expect(p.lampAt('LV', 60)).toBe('INFO');
    expect(p.signalAt('lv.batt', 0.6)).toBe(10.92);
    expect(tl.events).toHaveLength(18);
    expect(blocks(tl).map((b) => [b.index, b.event])).toEqual([[0, null], [1, 'summary-up'], [2, 'lamp-cmd'], [3, 'rest']]);
  });

  it('proactive alert: four proactive notifications over five channels', () => {
    const tl = compileStory(def(NOTIFY_STORY.proactive), 1);
    const notes = tl.events.filter((e) => e.notify);
    expect(notes.filter((e) => e.key?.startsWith(PROACTIVE_KEY_PREFIX)).map((e) => e.key)).toEqual(['proactive-portal', 'proactive-app', 'proactive-cluster', 'proactive-fleet']);
    expect(new Set(notes.map((e) => e.notify?.channel)).size).toBe(5);
  });
});
