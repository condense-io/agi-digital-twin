import { describe, expect, it } from 'vitest';
import type { StoryEvent } from '@/story/contracts';
import { coalesceStoryEvents, type LogGroup } from '@/pages/twin/story/log/model';
import { buildEffectsIndex, detailView, evidenceText, fmtBytes, rowView, type DetailContext } from '@/pages/twin/story/log/rowView';
import { SEVERITY_COLOR, SEVERITY_GLYPH, SEVERITY_WORD, SOURCE_WORD } from '@/pages/twin/story/vocab';

const ev = (seq: number, p: Partial<StoryEvent> = {}): StoryEvent => ({ id: `s#${seq}`, seq, t: seq, category: 'notification', severity: 'info', source: 'edge', kind: 'observation', title: `E ${seq}`, ...p });
const one = (e: StoryEvent): LogGroup => ({ key: e.id, first: e, last: e, members: [e] });
const ctxOf = (events: readonly StoryEvent[], over: Partial<DetailContext> = {}): DetailContext => {
  const index = buildEffectsIndex(events);
  return {
    eventById: (id) => events.find((e) => e.id === id) ?? null,
    effectsOf: (id) => index.get(id) ?? [],
    visibleCount: events.length,
    ruleTitle: () => null,
    signerOf: () => null,
    ...over,
  };
};

describe('rowView', () => {
  it('takes glyph, colour and words from vocab', () => {
    const v = rowView(one(ev(1, { severity: 'warning', source: 'cloud' })), 'notification');
    expect(v.glyph).toBe(SEVERITY_GLYPH.warning);
    expect(v.color).toBe(SEVERITY_COLOR.warning);
    expect(v.severityWord).toBe(SEVERITY_WORD.warning);
    expect(v.sourceWord).toBe(SOURCE_WORD.cloud);
    expect(v.time).toBe('00:01.0');
  });

  it('a coalesced group shows the most severe member and a repeat line', () => {
    const members = [ev(10, { severity: 'info' }), ev(16, { severity: 'warning' }), ev(24, { severity: 'advisory' })].map((e) => ({ ...e, title: 'Same' }));
    const g = coalesceStoryEvents(members)[0]!;
    const v = rowView(g, 'notification');
    expect(v.severity).toBe('warning');
    expect(v.repeat).toBe('3 events, 00:10.0–00:24.0');
    expect(v.memberIds).toHaveLength(3);
    expect(v.hasDetails).toBe(true);
  });

  it('badges: DTC chips upper-cased and de-duplicated, ledger index, rule id', () => {
    const a = ev(1, { dtc: ['p0a93', 'U0111'], ledger: { index: 3, hash: 'h' }, rule: { id: 'E-INV-01', version: 1 }, title: 'X' });
    const b = ev(2, { dtc: ['P0A93'], title: 'X' });
    const v = rowView({ key: a.id, first: a, last: b, members: [a, b] }, 'notification');
    expect(v.dtc).toEqual(['P0A93', 'U0111']);
    expect(v.ledgerIndex).toBe(3);
    expect(v.ruleId).toBe('E-INV-01');
  });

  it('sets foreignCategory only when the event category differs from the story', () => {
    expect(rowView(one(ev(1, { category: 'rca' })), 'notification').foreignCategory).toBe('rca');
    expect(rowView(one(ev(1)), 'notification').foreignCategory).toBeNull();
  });

  it('aria label reads time, severity, title, detail, source and the seek hint', () => {
    const e = ev(1, { t: 12.5, severity: 'warning', title: 'Inverter hot', detail: 'Inverter 6 °C above model', source: 'edge' });
    expect(rowView(one(e), 'notification').ariaLabel).toBe('00:12.5, Warning. Inverter hot. Inverter 6 °C above model. Edge. Seek to 1 s before.');
  });
});

describe('detailView', () => {
  it('resolves causedBy chronologically and skips unknown ids', () => {
    const a = ev(1);
    const b = ev(2);
    const c = ev(3, { causedBy: ['s#2', 's#404', 's#1'] });
    const d = detailView(one(c), ctxOf([a, b, c]));
    expect(d.causes.map((x) => x.id)).toEqual(['s#1', 's#2']);
  });

  it('lists effects only up to the visible count', () => {
    const a = ev(0);
    const b = ev(1, { causedBy: ['s#0'] });
    const c = ev(2, { causedBy: ['s#0'] });
    const all = [a, b, c];
    expect(detailView(one(a), ctxOf(all, { visibleCount: 2 })).effects.map((x) => x.id)).toEqual(['s#1']);
    expect(detailView(one(a), ctxOf(all)).effects.map((x) => x.id)).toEqual(['s#1', 's#2']);
  });

  it('link, ledger, notify, capture, gate and rulebook lines use the exact copy', () => {
    const e = ev(1, {
      link: { dir: 'up', payload: 'freeze-frame', bytes: 12288, latencyMs: 85 },
      notify: { channel: 'app', audience: 'owner', title: 'Slot ready', body: 'b' },
      capture: { label: 'P0A93 scene', windowS: 240 },
      gate: { id: 'g', label: 'Deploy patch', approver: 'Quality engineer' },
      rulebook: { version: '4.2.1', reason: 'Personalised' },
      ledger: { index: 2, hash: 'ab'.repeat(32) },
      rule: { id: 'C-RCA-01', version: 3 },
      stage: 'notify',
      kind: 'escalation',
    });
    const d = detailView(one(e), ctxOf([e], { signerOf: () => 'key-1' }));
    expect(d.link).toBe('Uplink · Freeze frame · 12.0 kB · 85 ms');
    expect(d.notify).toBe('Owner app to the owner: Slot ready');
    expect(d.capture).toBe('P0A93 scene: last 30 min, simulated as 4 min');
    expect(d.gate).toBe('Deploy patch · approver: Quality engineer');
    expect(d.rulebook).toBe('Rulebook 4.2.1: Personalised');
    expect(d.ledger).toMatch(/^Block 2 · .+ · signed by key-1 \(simulated\)$/);
    expect(d.rule).toBe('C-RCA-01 v3 (cloud rule)');
    expect(d.kindWord).toBe('Escalation');
    expect(d.stageWord).toBe('Notify');
    expect(d.members).toBeNull();
  });

  it('edge rules show their title when known', () => {
    const e = ev(1, { rule: { id: 'E-INV-01', version: 1 } });
    expect(detailView(one(e), ctxOf([e], { ruleTitle: () => 'Inverter cooling' })).rule).toBe('E-INV-01 v1: Inverter cooling');
    expect(detailView(one(e), ctxOf([e])).rule).toBe('E-INV-01 v1');
  });
});

describe('formatting', () => {
  it('evidenceText formats signals with units and limits', () => {
    const l = evidenceText({ kind: 'signal', channel: 'inv.temp', label: 'Inverter temperature above model', value: 22, unit: '°C', limit: 15 });
    expect(l.text).toBe('Inverter temperature above model: 22 °C (limit 15 °C)');
    expect(evidenceText({ kind: 'dtc', code: 'P0A93', status: 'confirmed' })).toMatchObject({ text: 'P0A93 confirmed', dtc: 'P0A93' });
    expect(evidenceText({ kind: 'log', source: 'gw', line: 'x' }).mono).toBe(true);
  });

  it('fmtBytes', () => {
    expect(fmtBytes(512)).toBe('512 B');
    expect(fmtBytes(12288)).toBe('12.0 kB');
    expect(fmtBytes(3145728)).toBe('3.0 MB');
  });
});
