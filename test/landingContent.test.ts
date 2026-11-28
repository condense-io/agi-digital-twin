import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { EXPOSED_SENSORS, SENSOR_IDS } from '@/core/sensors';
import { SENSOR_ANCHORS } from '@/core/vehicleSpec';
import { CHANNEL_COUNT, FAILURES, MOTION_BEATS, PIPELINE, SENSORS, TWIN_BEATS } from '@/pages/landing/content';
import { BRAND } from '@/app/brand';
import { SENSOR_COUNT } from '@/pages/landing/story';
import { SENSOR_SHOTS } from '@/three/landing/shots';

/** The landing's sensor copy matches what the simulation actually carries. */
describe('landing: the sensors section is the simulated suite', () => {
  it('17 families, one beat and one shot each, every pin on a real anchor', () => {
    expect(SENSORS).toHaveLength(17);
    expect(SENSOR_COUNT).toBe(SENSORS.length);
    expect(SENSOR_SHOTS).toHaveLength(SENSORS.length);
    for (const s of SENSORS) {
      expect(s.anchors.length, s.id).toBeGreaterThan(0);
      expect(s.anchors.length, s.id).toBeLessThanOrEqual(4); // four pins on the stage
      for (const a of s.anchors) expect(SENSOR_ANCHORS[a], `${s.id} → ${a}`).toBeDefined();
    }
  });

  it('every pinned sensor is a simulated channel (or its unit), at the simulation’s own rate', () => {
    const units = new Set(SENSOR_IDS.map((id) => id.split('.')[0]!));
    for (const s of SENSORS)
      for (const a of s.anchors) expect(SENSOR_IDS.includes(a) || units.has(a), `${s.id} → ${a} is not simulated`).toBe(true);
    const rate = (id: string) => `${EXPOSED_SENSORS.find((d) => d.id === id)!.rateHz} Hz`;
    expect(SENSORS.find((s) => s.id === 'ws')!.rate).toBe(rate('ws.fl'));
    expect(SENSORS.find((s) => s.id === 'sas')!.rate).toBe(rate('sas'));
    expect(SENSORS.find((s) => s.id === 'rh')!.rate).toBe(rate('rh.fl'));
    expect(SENSORS.find((s) => s.id === 'uss')!.rate).toBe(rate('uss.r1'));
  });

  it('the hero’s channel count is the number of exposed channels', () => {
    const hero = readFileSync('src/pages/landing/sections/Hero.tsx', 'utf8');
    expect(hero).toContain(`value: '${SENSOR_IDS.length}'`);
    expect(SENSOR_IDS).toHaveLength(45);
    expect(CHANNEL_COUNT).toBe(SENSOR_IDS.length);
  });
});

/** UI spec §6: calm, engineering-grade copy that fits its slots. */
describe('landing copy', () => {
  const SECTIONS = ['Hero', 'TwinStory', 'Sensors', 'Failures', 'MotionBeat', 'Architecture', 'Closing'];
  const stripComments = (src: string) => src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
  /** Visible text only: the section sources without comments, plus the copy data and the brand strings. */
  const visible = [
    ...SECTIONS.map((n) => stripComments(readFileSync(`src/pages/landing/sections/${n}.tsx`, 'utf8'))),
    JSON.stringify({ SENSORS, FAILURES, TWIN_BEATS, MOTION_BEATS, PIPELINE }),
    JSON.stringify(BRAND),
    // the stage's car tags (the rest of Stage.tsx is code, not copy)
    /const TAGS = \[[\s\S]*?\] as const;/.exec(readFileSync('src/pages/landing/Stage.tsx', 'utf8'))?.[0] ?? '',
  ].join(' ');

  it('uses none of the banned phrasing (§6.6)', () => {
    const banned = [
      /\bliving\b/i,
      /\balive\b/i,
      /\bmagic\b/i,
      /\bseamless/i,
      /cutting-edge/i,
      /revolutionary/i,
      /next-gen/i,
      /Heavily equipped/,
      /Built for failure/,
      /Motion is data/,
      /\bknows\b/,
      /telling the truth/,
      /nowhere to hide/,
      /\bculprit\b/,
      /flat-lined/,
      /acted out/,
      /snaps back/,
      /rides along/,
      /in milliseconds/,
      /\bsimply\b/,
      /\beasily\b/,
      /✓✗✗/,
      /\bTTD\b/,
      /\bDx\b/,
      /RESID\./,
      /\byellow\b/,
      /1 \/ 60 s/,
      /\bLaunch (the )?twin\b/,
    ];
    for (const re of banned) expect(visible, String(re)).not.toMatch(re);
  });

  it('keeps every slot within its length limit (§6.5)', () => {
    for (const f of FAILURES) {
      expect(f.title.length, f.title).toBeLessThanOrEqual(44);
      expect(f.stateLabel.length, f.stateLabel).toBeLessThanOrEqual(24);
    }
    for (const s of SENSORS) {
      expect(s.name.length, s.name).toBeLessThanOrEqual(44);
      // the stage callout reads "{short} · {rate}" and stays within an annotation label's 28 characters
      expect(`${s.short} · ${s.rate}`.length, s.short).toBeLessThanOrEqual(28);
    }
    expect(BRAND.tagline.length).toBeLessThanOrEqual(48);
  });
});
