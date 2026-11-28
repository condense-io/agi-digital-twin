import { describe, expect, it } from 'vitest';
import type { SensorReading, TwinEvent } from '@/core/contracts';
import { relaxDots } from '@/three/twin/dotSpread';
import { countsText, deviceClass, groupChannels, openGroups } from '@/pages/twin/healthGroups';
import { coalesceAlarms, eventKeys } from '@/pages/twin/announce';
import { deviceDefaultModel, effectiveModel } from '@/pages/twin/store';
import { readUrl } from '@/pages/twin/urlState';
import { isFormField } from '@/pages/twin/useKeyboard';
import { carShare, closeUpLabel, CLOSE_UP_SHARE, layoutLabels, overlaps, type LabelIn, type Rect, type Side } from '@/three/twin/labelLayout';
import { EXPOSED_SENSORS } from '@/core/sensors';
import { coalesceEvents, describeGroup, describeTwinEvent, timelineMarkers } from '@/pages/twin/events';
import { annotationText, channelNames, driveStateWord, enumWord, LAMP_STATE_WORD } from '@/pages/twin/names';
import { TELL_TALE_SHORT } from '@/ui/tellTaleGlyphs';

function mulberry32(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const rectOf = (o: { x: number; y: number }, l: LabelIn): Rect => ({ x0: o.x, y0: o.y, x1: o.x + l.w, y1: o.y + l.h });

describe('sensor label layout (spec §4.7: outside the car, inside the stage, no collisions, no fit no label)', () => {
  it('keeps every drawn label off the car, inside the stage and off each other, with a leader to its hotspot', () => {
    const rnd = mulberry32(7);
    let total = 0;
    let none = 0;
    for (let trial = 0; trial < 300; trial++) {
      const W = 360 + Math.floor(rnd() * 1000);
      const H = 420 + Math.floor(rnd() * 400);
      const band: Rect = { x0: 12, y0: 12, x1: W - 12, y1: H - 12 };
      const cw = W * (0.25 + rnd() * 0.45);
      const ch = (band.y1 - band.y0) * (0.2 + rnd() * 0.3);
      const cx = band.x0 + (band.x1 - band.x0 - cw) * rnd();
      const cy = band.y0 + (band.y1 - band.y0 - ch) * rnd();
      const car: Rect = { x0: cx, y0: cy, x1: cx + cw, y1: cy + ch };
      const n = 1 + Math.floor(rnd() * 6);
      const labels: LabelIn[] = Array.from({ length: n }, (_, i) => ({
        key: `s${i}`,
        ax: car.x0 + rnd() * cw,
        ay: car.y0 + rnd() * ch,
        w: 90 + Math.floor(rnd() * 110),
        h: 22,
        prio: Math.floor(rnd() * 3) * 10,
      }));
      const out = layoutLabels(labels, car, band);
      expect(out).toHaveLength(n);
      total += n;
      none += out.filter((o) => o.side === 'none').length;
      const rects = out.map((o, i) => rectOf(o, labels[i]!));
      out.forEach((o, i) => {
        const r = rects[i]!;
        expect(o.key).toBe(labels[i]!.key);
        if (o.side === 'none') return; // not drawn: it stays in the alarm list and the health table
        expect(overlaps(r, car), `trial ${trial} label ${i} on the car`).toBe(false);
        expect(r.x0 >= band.x0 - 0.5 && r.x1 <= band.x1 + 0.5 && r.y0 >= band.y0 - 0.5 && r.y1 <= band.y1 + 0.5, `trial ${trial} label ${i} out of the stage`).toBe(true);
        // the leader ends on the label's edge
        expect(o.lx >= r.x0 - 1e-6 && o.lx <= r.x1 + 1e-6 && o.ly >= r.y0 - 1e-6 && o.ly <= r.y1 + 1e-6).toBe(true);
      });
      for (let i = 0; i < rects.length; i++)
        for (let j = i + 1; j < rects.length; j++) {
          if (out[i]!.side === 'none' || out[j]!.side === 'none') continue;
          expect(overlaps(rects[i]!, rects[j]!), `trial ${trial}: labels ${i} and ${j} collide`).toBe(false);
        }
    }
    // almost every label finds a slot around the car
    expect(none / total).toBeLessThan(0.05);
  });

  it('places a front-wheel alarm beside or below the car, not on the wheel (side view, 1280-px viewport)', () => {
    const car: Rect = { x0: 170, y0: 300, x1: 520, y1: 470 };
    const band: Rect = { x0: 12, y0: 12, x1: 648, y1: 540 };
    const [o] = layoutLabels([{ key: 'ws.fl', ax: 240, ay: 435, w: 170, h: 22, prio: 50 }], car, band);
    expect(['left', 'bottom']).toContain(o!.side);
    expect(overlaps(rectOf(o!, { key: '', ax: 0, ay: 0, w: 170, h: 22, prio: 0 }), car)).toBe(false);
  });

  it('avoids obstacles (the camera chip, the road-feature tag) and stacks labels on one side', () => {
    const car: Rect = { x0: 300, y0: 200, x1: 600, y1: 320 };
    const band: Rect = { x0: 0, y0: 60, x1: 900, y1: 560 };
    const tag: Rect = { x0: 120, y0: 240, x1: 290, y1: 262 };
    const chip: Rect = { x0: 12, y0: 12, x1: 280, y1: 44 };
    const labels: LabelIn[] = [0, 1, 2].map((i) => ({ key: `l${i}`, ax: 310, ay: 250 + i, w: 150, h: 22, prio: 10 }));
    const out = layoutLabels(labels, car, band, [tag, chip]);
    const rects = out.map((o, i) => rectOf(o, labels[i]!));
    for (const r of rects) {
      expect(overlaps(r, tag)).toBe(false);
      expect(overlaps(r, chip)).toBe(false);
    }
    for (let i = 0; i < 3; i++) for (let j = i + 1; j < 3; j++) expect(overlaps(rects[i]!, rects[j]!)).toBe(false);
  });

  it('no fit, no label: a label that cannot be placed (or needs too long a leader) is not drawn', () => {
    // a stage almost filled by the car: no free side
    const band: Rect = { x0: 12, y0: 12, x1: 388, y1: 300 };
    const car: Rect = { x0: 14, y0: 14, x1: 386, y1: 298 };
    const [o] = layoutLabels([{ key: 'a', ax: 200, ay: 150, w: 160, h: 22, prio: 50 }], car, band);
    expect(o!.side).toBe('none');
    expect(Number.isNaN(o!.x)).toBe(true);
    // the leader cap: an anchor deep inside a long car gets no label rather than a long leader
    const wide: Rect = { x0: 100, y0: 100, x1: 900, y1: 400 };
    const stage: Rect = { x0: 12, y0: 12, x1: 1000, y1: 520 };
    const deep = layoutLabels([{ key: 'b', ax: 500, ay: 250, w: 140, h: 22, prio: 50 }], wide, stage, [], new Map(), { maxLeader: 120 });
    expect(deep[0]!.side).toBe('none');
    const near = layoutLabels([{ key: 'c', ax: 500, ay: 380, w: 140, h: 22, prio: 50 }], wide, stage, [], new Map(), { maxLeader: 120 });
    expect(near[0]!.side).toBe('bottom');
  });

  it('close-up (the car covers 60 % of the stage or more): only the selected label, in the nearest free corner', () => {
    const stage: Rect = { x0: 12, y0: 12, x1: 628, y1: 468 };
    expect(carShare(null, stage)).toBe(1);
    expect(carShare({ x0: 0, y0: 0, x1: 640, y1: 480 }, stage)).toBe(1);
    expect(carShare({ x0: 200, y0: 200, x1: 300, y1: 300 }, stage)).toBeLessThan(CLOSE_UP_SHARE);
    const chip: Rect = { x0: 12, y0: 12, x1: 260, y1: 44 };
    const l: LabelIn = { key: 'ws.fl', ax: 120, ay: 90, w: 170, h: 22, prio: 100 };
    const o = closeUpLabel(l, stage, [chip])!;
    expect(o.side).toBe('corner');
    const r = rectOf(o, l);
    expect(overlaps(r, chip)).toBe(false);
    expect(r.x0 >= stage.x0 && r.x1 <= stage.x1 && r.y0 >= stage.y0 && r.y1 <= stage.y1).toBe(true);
    // the corner next to the anchor (top-left, slid below the chip)
    expect(r.x0).toBe(stage.x0);
    expect(r.y0).toBeGreaterThanOrEqual(chip.y1);
    const br = closeUpLabel({ ...l, ax: 600, ay: 450 }, stage, [chip])!;
    expect([br.x + 170, br.y + 22]).toEqual([stage.x1, stage.y1]);
  });

  it('keeps last frame side when it is nearly as good (no flicker)', () => {
    const car: Rect = { x0: 200, y0: 200, x1: 500, y1: 300 };
    const band: Rect = { x0: 0, y0: 0, x1: 700, y1: 500 };
    const l: LabelIn = { key: 'k', ax: 350, ay: 250, w: 100, h: 22, prio: 0 };
    const free = layoutLabels([l], car, band)[0]!;
    const other: Side = free.side === 'top' ? 'bottom' : 'top';
    expect(layoutLabels([l], car, band, [], new Map([['k', other]]))[0]!.side).toBe(other);
  });
});

describe('annotation and channel names (spec §6.4, §4.7 rule 10)', () => {
  it('names channels one way everywhere: dense, full and a short tag', () => {
    expect(channelNames('ws.fl', 'Wheel speed FL')).toEqual({ dense: 'Wheel speed FL', full: 'Wheel speed · front left', tag: 'Wheel speed FL' });
    expect(channelNames('imu', 'IMU long. accel').dense).toBe('Longitudinal acceleration');
    expect(channelNames('imu.ax', 'Longitudinal accel').dense).toBe('Longitudinal acceleration');
    expect(channelNames('uss.r1', 'Rear ultrasonic 1 (left outer)')).toMatchObject({ dense: 'Rear parking sensor 1', full: 'Rear parking sensor 1 · left outer' });
    expect(channelNames('lamp.brake_l', 'Brake lamp L current').dense).toBe('Brake lamp current, left');
    expect(channelNames('bms.vmin', 'Cell voltage min').dense).toBe('Lowest cell voltage');
    // raw ids and shorthand never reach a label; every annotation fits 28 characters
    for (const d of EXPOSED_SENSORS) {
      const n = channelNames(d.id, d.label);
      expect(n.dense, d.id).not.toMatch(/\b(ws|imu|tpms|sas|WS|SAS|accel)\b|long\.|lat\./);
      expect(n.tag.length, d.id).toBeLessThanOrEqual(20);
      for (const st of ['Normal', 'Pending', 'Alarm', 'Stale', 'No data']) {
        const a = annotationText(n.tag, st);
        expect(`${a.text}${a.sub ? ` · ${a.sub}` : ''}`.length, `${d.id} · ${st}`).toBeLessThanOrEqual(28);
      }
    }
    expect(annotationText('Wheel speed FL', 'Alarm')).toEqual({ text: 'Wheel speed FL', sub: 'Alarm' });
  });

  it('uses sentence-case states and "amber" for lamps', () => {
    expect(LAMP_STATE_WORD.YELLOW).toBe('Amber: malfunction');
    expect(Object.values(LAMP_STATE_WORD).join(' ')).not.toMatch(/yellow/i);
    expect(driveStateWord('DRIVING')).toBe('Driving');
    expect(enumWord('NO_DATA')).toBe('No data');
    expect(TELL_TALE_SHORT.BTEMP).toBe('BTMP');
  });
});

describe('event log and timeline (spec §6.9, §7 rule 8)', () => {
  const ev = (t: number, id: string, kind: TwinEvent['kind'], from?: string, to?: string, message = ''): TwinEvent => ({ t, id, kind, from, to, message });
  const nameOf = (id: string) => (id === 'ws.fl' ? 'Wheel speed FL' : id === 'radar.tgt' ? 'Front radar target count' : id);

  it('composes event text from structured fields', () => {
    expect(describeTwinEvent(ev(85.2, 'ws.fl', 'rule', 'PENDING', 'ALARM', 'Wheel speed FL: PENDING → ALARM (residual -12.23 km/h) · SENSOR'), nameOf)).toEqual({
      title: 'Wheel speed FL: Pending → Alarm',
      detail: 'Residual −12.2 km/h · sensor fault',
    });
    expect(describeTwinEvent(ev(1, 'f1', 'fault', undefined, 'ACTIVE', 'Fault zero injected on ws.fl'), nameOf).title).toBe('Fault started: Zero output, Wheel speed FL');
    expect(describeTwinEvent(ev(9, 'f1', 'fault', 'ACTIVE', 'CLEARED', 'Fault zero on ws.fl ended'), nameOf).title).toBe('Fault ended: Zero output, Wheel speed FL');
    expect(describeTwinEvent(ev(3, 'mode', 'mode', 'STOPPED', 'DRIVING', 'Mode STOPPED → DRIVING'), nameOf).title).toBe('Drive state: Stopped → Driving');
    expect(describeTwinEvent(ev(4, 'feature:1', 'feature', undefined, 'breaker', 'Front axle at Speed breaker #2 · 17 cm'), nameOf).title).toBe('Front axle: speed breaker 2 (17 cm)');
  });

  it('coalesces a flapping channel (3 or more transitions, each within 10 s) into one row', () => {
    const flap: TwinEvent[] = [];
    for (let i = 0; i < 12; i++) flap.push(ev(10 + i * 2, 'radar.tgt', 'rule', i % 2 ? 'PENDING' : 'NORMAL', i % 2 ? 'NORMAL' : 'PENDING'));
    const list = [ev(5, 'mode', 'mode', 'PARKED', 'DRIVING'), ...flap, ev(80, 'radar.tgt', 'rule', 'NORMAL', 'PENDING'), ev(81, 'ws.fl', 'rule', 'NORMAL', 'PENDING')];
    const g = coalesceEvents(list);
    expect(g.map((x) => x.count)).toEqual([1, 12, 1, 1]); // the 80 s transition is > 10 s after the chain: its own row
    expect(describeGroup(g[1]!, nameOf).title).toBe('Front radar target count: Normal ↔ Pending ×12');
    expect(coalesceEvents([ev(1, 'a', 'rule', 'NORMAL', 'PENDING'), ev(2, 'a', 'rule', 'PENDING', 'NORMAL')]).map((x) => x.count)).toEqual([1, 1]);
  });

  it('thins timeline ticks to at most one per 3 px; merged ticks keep the worst tone and are taller', () => {
    const list: TwinEvent[] = [];
    for (let i = 0; i < 400; i++) list.push(ev(i * 0.5, `s${i % 37}`, 'rule', 'NORMAL', i % 9 === 0 ? 'ALARM' : 'PENDING'));
    const m = timelineMarkers(list, 200, 600, nameOf);
    for (let i = 1; i < m.length; i++) expect((m[i]!.x - m[i - 1]!.x) * 600).toBeGreaterThanOrEqual(3 - 1e-9);
    expect(m.reduce((a, x) => a + x.count, 0)).toBe(400);
    expect(m.some((x) => x.count > 1 && x.h > 12)).toBe(true);
    const merged = timelineMarkers([ev(10, 'a', 'rule', 'NORMAL', 'PENDING'), ev(10.1, 'b', 'rule', 'PENDING', 'ALARM')], 200, 600, nameOf);
    expect(merged).toHaveLength(1);
    expect(merged[0]!.tone).toBe('ALARM');
    // transitions back to Normal are not ticks (nor P / N stops)
    expect(timelineMarkers([ev(10, 'a', 'rule', 'PENDING', 'NORMAL')], 200, 600, nameOf)).toHaveLength(0);
  });
});

describe('alarm announcements and event keys (M7, M8)', () => {
  it('announces one alarm verbatim and coalesces several', () => {
    expect(coalesceAlarms([])).toBe('');
    expect(coalesceAlarms(['Alarm: Wheel speed FL.'])).toBe('Alarm: Wheel speed FL.');
    expect(coalesceAlarms(['Alarm: A.', 'Alarm: B.'])).toBe('2 new alarms: Alarm: A. Alarm: B.');
  });

  it('gives event rows keys that survive new events (never the index)', () => {
    const ev = (t: number, id: string, kind: TwinEvent['kind'], to?: string): TwinEvent => ({ t, id, kind, to, message: '' });
    const a = [ev(1, 'ws.fl', 'rule', 'PENDING'), ev(2, 'ws.fl', 'rule', 'ALARM'), ev(2, 'f1', 'fault')];
    const k1 = eventKeys(a);
    const k2 = eventKeys([...a, ev(3, 'mode', 'mode')]);
    expect(k2.slice(0, 3)).toEqual(k1);
    expect(new Set(k1).size).toBe(3);
    // true duplicates stay distinct and stable
    const d = eventKeys([ev(5, 'x', 'gap'), ev(5, 'x', 'gap')]);
    expect(d[0]).not.toBe(d[1]);
    expect(eventKeys([ev(5, 'x', 'gap'), ev(5, 'x', 'gap'), ev(6, 'y', 'gap')]).slice(0, 2)).toEqual(d);
  });
});

describe('one consistent car: the Q1 by default on every device', () => {
  it('starts every device on the Q1, whatever its capabilities', () => {
    expect(deviceDefaultModel({ coarsePointer: true, deviceMemory: 8, hardwareConcurrency: 8 })).toBe('q1');
    expect(deviceDefaultModel({ deviceMemory: 4, hardwareConcurrency: 8 })).toBe('q1');
    expect(deviceDefaultModel({ deviceMemory: 8, hardwareConcurrency: 16, saveData: true })).toBe('q1');
    expect(deviceDefaultModel({ deviceMemory: 8, hardwareConcurrency: 16 })).toBe('q1');
    expect(deviceDefaultModel({})).toBe('q1');
    expect(deviceDefaultModel()).toBe('q1');
  });

  it('shows the Q1 unless the dev-only URL override asks for the concept model', () => {
    const base = { tier: 'high' as const, lowSeen: false };
    expect(effectiveModel({ ...base, model: null, autoModel: 'q1' })).toBe('q1');
    expect(effectiveModel({ ...base, model: null })).toBe('q1');
    expect(effectiveModel({ ...base, model: 'concept', autoModel: 'q1' })).toBe('concept'); // ?model=concept
    expect(effectiveModel({ tier: 'low', lowSeen: true, model: null, autoModel: 'q1' })).toBe('q1');
    expect(readUrl('?model=concept').model).toBe('concept'); // still parsed (undocumented)
  });
});

describe('keyboard shortcuts (L4)', () => {
  it('reads keys=0/1 from the URL and rejects anything else', () => {
    expect(readUrl('?keys=0').keys).toBe(false);
    expect(readUrl('?keys=1').keys).toBe(true);
    expect(readUrl('?keys=off').keys).toBeUndefined();
  });

  it('treats every input, select, textarea and editable element as a form field', () => {
    const el = (tagName: string, isContentEditable = false) => ({ tagName, isContentEditable }) as unknown as Element;
    for (const t of ['INPUT', 'SELECT', 'TEXTAREA']) expect(isFormField(el(t))).toBe(true);
    expect(isFormField(el('DIV', true))).toBe(true);
    expect(isFormField(el('BUTTON'))).toBe(false);
    expect(isFormField(null)).toBe(false);
  });
});

describe('sensor dots: every channel keeps its own dot, nudged apart on screen (user feedback)', () => {
  const dist = (o: Float32Array, x: number[], y: number[], i: number, j: number) => Math.hypot(x[i]! + o[i * 2]! - (x[j]! + o[j * 2]!), y[i]! + o[i * 2 + 1]! - (y[j]! + o[j * 2 + 1]!));

  it('leaves well-separated dots exactly where they are', () => {
    const x = [10, 60, 120, 300];
    const y = [10, 40, 200, 90];
    const out = new Float32Array(8);
    relaxDots(x, y, [1, 1, 1, 1], 4, out, 10, 14);
    expect([...out].every((v) => v === 0)).toBe(true);
  });

  it('opens coincident anchors (one device, several channels) into a small, stable ring', () => {
    const x = [200, 200, 200];
    const y = [150, 150, 150];
    const a = new Float32Array(6);
    const b = new Float32Array(6);
    relaxDots(x, y, [1, 1, 1], 3, a, 10, 14);
    relaxDots(x, y, [1, 1, 1], 3, b, 10, 14);
    expect([...a]).toEqual([...b]); // deterministic: no flicker frame to frame
    for (let i = 0; i < 3; i++) {
      expect(Math.hypot(a[i * 2]!, a[i * 2 + 1]!)).toBeLessThanOrEqual(14 + 1e-6);
      for (let j = i + 1; j < 3; j++) expect(dist(a, x, y, i, j)).toBeGreaterThan(7);
    }
  });

  it('spreads a dense random set, ignores hidden dots, and never moves a dot further than the cap', () => {
    let seed = 11;
    const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
    const n = 45;
    const x = Array.from({ length: n }, () => 300 + rnd() * 120);
    const y = Array.from({ length: n }, () => 200 + rnd() * 60);
    const on = Array.from({ length: n }, (_, i) => (i % 9 === 0 ? 0 : 1));
    const out = new Float32Array(n * 2);
    relaxDots(x, y, on, n, out, 10, 14, 4);
    let close = 0;
    let pairs = 0;
    for (let i = 0; i < n; i++) {
      if (!on[i]) expect([out[i * 2], out[i * 2 + 1]]).toEqual([0, 0]);
      expect(Math.hypot(out[i * 2]!, out[i * 2 + 1]!)).toBeLessThanOrEqual(14 + 1e-6);
      for (let j = i + 1; j < n; j++) {
        if (!on[i] || !on[j]) continue;
        pairs++;
        if (dist(out, x, y, i, j) < 5) close++;
      }
    }
    expect(close / pairs).toBeLessThan(0.01); // dots no longer sit on top of each other
  });
});

describe('channel health grouping (user feedback: categorised by device class)', () => {
  const reading = (id: string, label: string, unit: string, group: SensorReading['group'], health: SensorReading['health'] = 'NORMAL', virtual = false): SensorReading =>
    ({ id, label, unit, group, health, virtual, measured: 0, twin: 0, residual: 0 }) as unknown as SensorReading;

  it('puts every exposed channel in the subsystem the team named', () => {
    const cls = (id: string) => {
      const d = EXPOSED_SENSORS.find((x) => x.id === id)!;
      return deviceClass(d.id, d.group, d.unit);
    };
    for (const id of ['ws.fl', 'rh.rr', 'sas', 'brake']) expect(cls(id), id).toBe('chassis');
    for (const id of ['imu', 'imu.ay', 'imu.gz']) expect(cls(id), id).toBe('inertial');
    for (const id of ['motor', 'pedal.acc', 'pedal.brk']) expect(cls(id), id).toBe('powertrain');
    for (const id of ['bms.pack', 'bms.vmin', 'bms.vmax', 'hv.iso']) expect(cls(id), id).toBe('battery');
    for (const id of ['cool.flow', 'cool.pump', 'cool.tin', 'motor.temp', 'inv.temp', 'bms.mod5']) expect(cls(id), id).toBe('thermal');
    for (const id of ['lamp.brake_l', 'lamp.brake_r']) expect(cls(id), id).toBe('body');
    for (const id of ['uss.r1', 'uss.f4', 'camera.fc', 'radar.tgt']) expect(cls(id), id).toBe('adas');
    expect(cls('gnss')).toBe('navigation');
    expect(cls('lv.batt')).toBe('lowVoltage');
    expect(cls('amb.temp')).toBe('environment');
    expect(cls('tpms.fl')).toBe('tyres');
    // the live feed's battery-temperature check (same id, °C) is thermal; the simulator's pack current is HV
    expect(deviceClass('bms.pack', 'battery', '°C')).toBe('thermal');
    expect(deviceClass('link', 'link', 's')).toBe('link');
    const names = groupChannels(EXPOSED_SENSORS.map((d) => reading(d.id, d.label, d.unit, d.group)), 'subsystem').map((g) => g.name);
    expect(names).toEqual(['Chassis', 'Tyres', 'Inertial', 'Powertrain', 'Battery and HV', 'Thermal', 'Body and lamps', 'Parking and ADAS', 'Navigation', 'Low voltage', 'Environment']);
  });

  it('group headers carry the worst state and the counts; alarms and pending open their group', () => {
    const list = [
      reading('ws.fl', 'Wheel speed FL', 'km/h', 'chassis', 'ALARM', true),
      reading('ws.fr', 'Wheel speed FR', 'km/h', 'chassis'),
      reading('sas', 'Steering angle', '°', 'chassis', 'PENDING'),
      reading('gnss', 'GNSS speed', 'km/h', 'gnss'),
    ];
    const [chassis, nav] = groupChannels(list, 'subsystem');
    expect(chassis!.worst).toBe('ALARM');
    expect(chassis!.members.map((m) => m.id)).toEqual(['ws.fl', 'sas', 'ws.fr']); // worst first
    expect(countsText(chassis!)).toBe('3 channels · 1 alarm · 1 pending · 1 virtual');
    expect(countsText(nav!)).toBe('1 channel');
    expect([...openGroups([chassis!, nav!], {}, null)]).toEqual(['chassis']);
    expect([...openGroups([chassis!, nav!], { chassis: false, navigation: true }, null)]).toEqual(['navigation']); // the viewer's choice wins
    expect([...openGroups([chassis!, nav!], { chassis: false }, 'gnss')]).toEqual(['navigation']);
  });

  it('groups by the warning lamp a channel feeds (lamps.ts), with the rest under "No warning lamp"', () => {
    const list = EXPOSED_SENSORS.map((d) => reading(d.id, d.label, d.unit, d.group));
    const g = groupChannels(list, 'lamp');
    const abs = g.find((x) => x.key === 'ABS')!;
    expect(abs.members.map((m) => m.id).sort()).toEqual(['ws.fl', 'ws.fr', 'ws.rl', 'ws.rr']);
    expect(g.find((x) => x.key === 'STR')!.members.map((m) => m.id)).toEqual(['sas']);
    expect(g.find((x) => x.key === 'ESC')!.members.map((m) => m.id)).toContain('sas'); // a channel feeding two lamps is under both
    expect(g.some((x) => x.key === 'NET')).toBe(false); // the timeout lamp would list everything
    expect(g[g.length - 1]!.name).toBe('No warning lamp');
    expect(g[g.length - 1]!.members.map((m) => m.id).sort()).toEqual(['amb.temp', 'gnss']);
  });
});
