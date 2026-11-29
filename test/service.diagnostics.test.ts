import { describe, expect, it } from 'vitest';
import type { Evidence, SceneRecord } from '@/story/contracts';
import { RESOLUTION_PATHS } from '@/story/contracts';
import { compileStory } from '@/story/engine/compose';
import { SEEDED_SCENES } from '@/story/scenes';
import { bookedDateText, bookingSlots, buildDiagnostics, evidenceText, parseBookings, slotHours } from '@/pages/service/diagnostics';
import { TEST_STORY } from './storyFixtures';

const NB = ' ';
const tl = compileStory(TEST_STORY, 7);
const rec = (over: Partial<SceneRecord> = {}): SceneRecord => ({
  v: 1,
  id: 'scn-d',
  kind: 'story',
  scenario: 'rca.engine-test',
  version: 3,
  seed: 7,
  faults: [],
  window: { fromS: 0, toS: 90 },
  label: 'L',
  createdAt: '2026-11-29T10:00:00.000Z',
  origin: 'customer',
  category: 'rca',
  ...over,
});
const build = (over: Partial<SceneRecord> = {}) => buildDiagnostics(rec(over), TEST_STORY, tl);

describe('service: diagnostics', () => {
  it('sorts trouble codes by safety, then severity, and keeps unknown codes last', () => {
    const d = build({ dtc: ['P0A93', 'P0ZZZ', 'P0A7E'] });
    expect(d.dtcs.map((r) => r.code)).toEqual(['P0A7E', 'P0A93', 'P0ZZZ']);
    expect(d.dtcs[2]!.entry).toBeNull();
  });

  it('uses the cloud ranking once it is revealed inside the window', () => {
    const d = build({ dtc: ['P0A7E'] });
    expect(d.causes.map((c) => [c.title, c.source])).toEqual([
      ['Coolant flow too low', 'cloud'],
      ['Hot ambient', 'cloud'],
    ]);
    expect(d.causeSource).toBe('cloud');
    expect(d.rcaPending).toBe(false);
    expect(d.freeze!.rows[0]).toEqual({ channel: 'bms.mod5', label: 'Module 5 temperature', value: `96.0${NB}°C` });
  });

  it('falls back to the catalogue when the window ends before the cloud result', () => {
    const d = build({ window: { fromS: 0, toS: 50 }, dtc: ['P0A7E'] });
    expect(d.rcaPending).toBe(true);
    expect(d.freeze).toBeNull();
    expect(d.causes[0]).toMatchObject({ title: 'Coolant flow too low (pump or blockage)', probability: 0.38, dtc: 'P0A7E', source: 'catalogue' });
  });

  it('merges parts to prepare and sums labour', () => {
    const d = build({ dtc: ['P0A93', 'P0A7E'] });
    expect(d.labourH).toBe(3.8);
    const names = d.parts.map((p) => p.name);
    expect(names).toContain('Battery coolant pump');
    expect(names).toContain('Drive-unit coolant pump');
    expect(new Set(names).size).toBe(names.length);
  });

  it('marks the primary resolution path', () => {
    const d = build({ dtc: ['P0A7E'] });
    expect(d.resolution.map((r) => r.path)).toEqual([...RESOLUTION_PATHS]);
    expect(d.resolution.filter((r) => r.primary).map((r) => r.path)).toEqual(['edge-self-fix']);
  });

  it('derives codes from the timeline when the record has none', () => {
    expect(build().dtcs.map((r) => r.code)).toEqual(['P0A7E']);
  });

  it('keeps legacy scenes empty', () => {
    const d = buildDiagnostics(SEEDED_SCENES[0]!, null, null);
    expect(d).toMatchObject({ dtcs: [], causes: [], parts: [], resolution: [], labourH: 0, causeSource: 'none' });
  });

  it('writes evidence as plain sentences with units', () => {
    const sig: Evidence = { kind: 'signal', label: 'Module 5', value: 96, unit: '°C', channel: 'bms.mod5', limit: 95 };
    expect(evidenceText(sig)).toBe(`Module 5: 96.0${NB}°C (limit 95.0${NB}°C)`);
    expect(evidenceText({ kind: 'dtc', code: 'P0A7E', status: 'confirmed' })).toBe('P0A7E confirmed');
    expect(evidenceText({ kind: 'note', text: 'A plain note' })).toBe('A plain note');
  });

  it('proposes three deterministic bay slots', () => {
    const s = bookingSlots('scn-abc', 3.8);
    expect(s).toEqual(bookingSlots('scn-abc', 3.8));
    expect(s).toHaveLength(3);
    expect(s.every((x) => x.hours === 4)).toBe(true);
    const bays = s.map((x) => x.bay);
    expect(new Set(bays).size).toBe(3);
    expect(bays.every((b) => b >= 1 && b <= 4)).toBe(true);
    expect(s.map((x) => x.dayOffset)).toEqual([1, 1, 2]);
    expect(slotHours(0)).toBe(1);
  });

  it('reads stored bookings defensively', () => {
    expect(parseBookings(null)).toEqual({});
    const out = parseBookings({ a: { slotId: 'x', bookedOn: '2026-11-29' }, b: 5, c: { slotId: 'y', bookedOn: 'tomorrow' } });
    expect(Object.keys(out)).toEqual(['a']);
    const text = bookedDateText('2026-11-29', { dayOffset: 1, time: '08:30' });
    expect(text).toContain('30');
    expect(text).toContain('Nov');
    expect(text).toContain('08:30');
  });
});
