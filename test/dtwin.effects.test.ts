/** Story effects layer: dial selection, card placement, effect resolution, the layer on both rigs, allocations, disposal. */
import * as THREE from 'three';
import { beforeAll, describe, expect, it } from 'vitest';
import type { EffectSpan, PartId } from '@/story/contracts';
import { PART_IDS } from '@/story/parts';
import { buildCarRig } from '@/three/car/buildCarRig';
import { buildGltfRig } from '@/three/car/gltfRig';
import { partAnchorLocal } from '@/three/car/partAnchor';
import type { CarRig } from '@/three/car/types';
import { createEffectsLayer } from '@/three/twin/effects';
import { ActiveSet, MAX_FLOWS, MAX_MARKERS } from '@/three/twin/effects/active';
import { rigLocalBox } from '@/three/twin/effects/carBox';
import { dialWarningCount, moreText, pickDialWarning } from '@/three/twin/effects/dial';
import { CHIP_BAND_PX, StoryEffectsLayer } from '@/three/twin/effects/layer';
import { newPlaceCard, PLACE_DEFAULTS, placeCards, type PlaceCard } from '@/three/twin/effects/placement';
import type { EffectsFrame, ObstacleRect } from '@/three/twin/effectsApi';
import { overlaps, type Rect } from '@/three/twin/labelLayout';
import { loadConceptInNode } from './glbNode';

const span = (id: string, effect: EffectSpan['effect'], fromS = 0): EffectSpan => ({ id, fromS, toS: 100, effect });
const FX: EffectSpan[] = [
  span('fx1', { kind: 'part-highlight', part: 'hv-battery', tone: 'warning', label: 'Pack 41 °C' }),
  span('fx2', { kind: 'part-isolated', part: 'obd-port', label: 'OBD port isolated' }),
  span('fx3', { kind: 'flow', from: 'hv-battery', to: 'drive-motor', tone: 'info', label: 'Traction' }),
  span('fx4', { kind: 'ar-callout', part: 'battery-coolant-loop', tone: 'alarm', title: 'Coolant flow too low', detail: 'Pump at 100 %, flow 2.1 L/min' }),
  span('fx5', { kind: 'dial-warning', tone: 'alarm', title: 'Battery temperature high', detail: 'Motor current reduced to 60 %', dtc: 'P0A7E', lamp: 'BTEMP' }),
];

function harness(rig: CarRig, w = 1100, h = 520) {
  const scene = new THREE.Scene();
  const world = new THREE.Group();
  scene.add(world);
  world.add(rig.root);
  const reports: ObstacleRect[][] = [];
  const host = { scene, world, setObstacles: (r: readonly ObstacleRect[]) => void reports.push(r.map((x) => ({ ...x }))), invalidate: () => {} };
  const camera = new THREE.PerspectiveCamera(40, w / h, 0.1, 500);
  camera.position.set(6.5, 3.2, 7.5);
  camera.lookAt(0, 0.6, 0);
  camera.updateMatrixWorld();
  scene.updateMatrixWorld(true);
  const layer = createEffectsLayer(host) as StoryEffectsLayer;
  const f: EffectsFrame = { t: 10, now: 100.37, reduced: false, inCabin: false, rig, camera, width: w, height: h, focusPart: null };
  return { scene, layer, f, reports };
}

const rectOf = (c: { x: number; y: number; w: number; h: number }): Rect => ({ x0: c.x, y0: c.y, x1: c.x + c.w, y1: c.y + c.h });

describe('dtwin dial warning selection', () => {
  const dial = (id: string, tone: 'alarm' | 'warning' | 'info' | 'ok', fromS: number) => span(id, { kind: 'dial-warning', tone, title: id }, fromS);
  it('picks the most severe, then the latest; ignores other kinds', () => {
    expect(pickDialWarning([])).toBeNull();
    expect(pickDialWarning([FX[0]!])).toBeNull();
    expect(pickDialWarning([dial('a', 'info', 0), dial('b', 'alarm', 5), dial('c', 'warning', 9)])!.id).toBe('b');
    expect(pickDialWarning([dial('a', 'alarm', 0), dial('b', 'alarm', 5)])!.id).toBe('b');
    expect(dialWarningCount([dial('a', 'info', 0), FX[0]!, dial('b', 'ok', 1)])).toBe(2);
    expect(moreText(0)).toBe('');
    expect(moreText(2)).toBe('+2 more');
    expect(moreText(99)).toBe('+5 more');
  });
});

describe('dtwin card placement', () => {
  const bounds: Rect = { x0: 12, y0: CHIP_BAND_PX, x1: 1088, y1: 508 };
  const car: Rect = { x0: 388, y0: 164, x1: 685, y1: 359 };
  const cards = (n: number): PlaceCard[] =>
    Array.from({ length: n }, (_, i) => Object.assign(newPlaceCard(), { prio: 100 - i * 10, kind: i === 0 ? 'dial' : 'callout', ax: 500 + i * 20, ay: 240 + i * 10, anchorOn: true, wFull: 206, hFull: 70, wCompact: 150, hCompact: 40 }) as PlaceCard);

  it('keeps every card inside the stage, off the car and off the other cards', () => {
    const cs = cards(5);
    placeCards(cs, 5, car, bounds);
    const shown = cs.filter((c) => c.shown);
    expect(shown.length).toBeGreaterThanOrEqual(3);
    for (const c of shown) {
      const r = rectOf(c);
      expect(r.x0 >= bounds.x0 - 0.5 && r.x1 <= bounds.x1 + 0.5 && r.y0 >= bounds.y0 - 0.5 && r.y1 <= bounds.y1 + 0.5).toBe(true);
      expect(overlaps(r, car)).toBe(false);
      for (const o of shown) if (o !== c) expect(overlaps(r, rectOf(o))).toBe(false);
      expect(Math.hypot(c.lx - c.ax, c.ly - c.ay)).toBeLessThanOrEqual(PLACE_DEFAULTS.maxLeader + 1e-6);
    }
  });

  it('respects the cap, highest priority first', () => {
    const cs = cards(5);
    placeCards(cs, 5, car, bounds, { ...PLACE_DEFAULTS, cap: 2 });
    expect(cs.filter((c) => c.shown).map((c) => c.prio)).toEqual([100, 90]);
  });

  it('puts the dial card in a free corner when no side fits, and hides others that do not fit', () => {
    const big: Rect = { x0: 40, y0: 70, x1: 1060, y1: 490 };
    const cs = cards(2);
    placeCards(cs, 2, big, bounds);
    expect(cs[0]!.shown).toBe(true);
    expect(cs[0]!.side).toBe('corner');
    expect(cs[0]!.compact).toBe(true);
  });

  it('keeps last frame’s side when it is nearly as good', () => {
    const cs = cards(1);
    placeCards(cs, 1, car, bounds);
    const first = cs[0]!.side;
    cs[0]!.prevSide = first;
    cs[0]!.ax += 3;
    placeCards(cs, 1, car, bounds);
    expect(cs[0]!.side).toBe(first);
  });
});

describe('dtwin effect resolution', () => {
  it('one marker per part and kind with the most severe tone; labels become tags; cards sorted by priority', () => {
    const a = new ActiveSet();
    a.resolve([...FX, span('fx6', { kind: 'part-highlight', part: 'hv-battery', tone: 'alarm' })], 'suspension-fr', null, 5);
    const parts = a.markers.slice(0, a.markerCount).map((m) => `${m.kind}:${m.part}:${m.tone}`);
    expect(parts).toEqual(['2:suspension-fr:focus', '0:hv-battery:alarm', '1:obd-port:isolated', '0:instrument-cluster:alarm']);
    expect(a.flowCount).toBe(1);
    expect(a.cards.slice(0, a.cardCount).map((c) => c.kind)).toEqual(['dial', 'focus', 'callout', 'tag', 'tag', 'tag']);
    const dial = a.cards[0]!;
    expect([dial.title, dial.code, dial.lamp]).toEqual(['Battery temperature high', 'P0A7E', 'BTEMP']);
  });
  it('caps markers at 24 and flows at 6', () => {
    const many: EffectSpan[] = PART_IDS.map((p, i) => span(`h${i}`, { kind: 'part-highlight', part: p, tone: 'info' }));
    for (let i = 0; i < 10; i++) many.push(span(`f${i}`, { kind: 'flow', from: PART_IDS[i]!, to: PART_IDS[i + 1]!, tone: 'ok' }));
    const a = new ActiveSet();
    a.resolve(many, null, null, 0);
    expect(a.markerCount).toBe(MAX_MARKERS);
    expect(a.flowCount).toBe(MAX_FLOWS);
  });
});

describe('dtwin part anchors on both rigs', () => {
  let concept: CarRig;
  beforeAll(async () => {
    const src = await loadConceptInNode();
    concept = buildGltfRig(src.gltf, src.manifest, 'physical');
  }, 60000);

  it('every part resolves inside each rig’s box (inflated by 0.5 m)', () => {
    for (const rig of [buildCarRig('physical'), concept]) {
      const box = rigLocalBox(rig).clone().expandByScalar(0.5);
      for (const p of PART_IDS) {
        const v = partAnchorLocal(p, rig);
        expect(Number.isFinite(v.x + v.y + v.z), `${rig.model} ${p}`).toBe(true);
        expect(box.containsPoint(v), `${rig.model} ${p}`).toBe(true);
      }
    }
  });

  it('the layer puts markers at partAnchorLocal on the concept coupé too', () => {
    const { layer, f } = harness(concept);
    layer.update(FX, f);
    for (const m of layer.debug().markers) {
      const v = partAnchorLocal(m.part as PartId, concept);
      expect(Math.hypot(v.x - m.local[0], v.y - m.local[1], v.z - m.local[2]), m.part).toBeLessThan(1e-9);
    }
  });
});

describe('dtwin effects layer', () => {
  it('draws markers, flow dashes and cards; follows the body; reports the cards as obstacles', () => {
    const rig = buildCarRig('physical');
    const { layer, f, reports } = harness(rig);
    layer.update(FX, f);
    const d = layer.debug();
    expect(d.visible).toBe(true);
    expect(d.markers.map((m) => m.part)).toEqual(['hv-battery', 'obd-port', 'instrument-cluster']);
    for (const m of d.markers) {
      const v = partAnchorLocal(m.part as PartId, rig);
      expect(Math.hypot(v.x - m.local[0], v.y - m.local[1], v.z - m.local[2])).toBeLessThan(1e-9);
    }
    expect(d.flowDashes).toBe(16);
    expect((d.root as THREE.Group).matrix.equals(rig.body.matrixWorld)).toBe(true);
    const shown = d.cards.filter((c) => c.shown);
    expect(shown.length).toBe(5);
    for (const c of shown) {
      const r = rectOf(c);
      expect(r.y0).toBeGreaterThanOrEqual(CHIP_BAND_PX - 0.5);
      expect(r.x1).toBeLessThanOrEqual(f.width - 12 + 0.5);
      if (d.carRect) expect(overlaps(r, d.carRect)).toBe(false);
    }
    expect(reports).toHaveLength(1);
    expect(reports[0]!).toHaveLength(5);
  });

  it('rebuilds only when the effects, the focused part or the rig change', () => {
    const { layer, f } = harness(buildCarRig('physical'));
    for (let i = 0; i < 50; i++) layer.update(FX, f);
    expect(layer.stats.rebuilds).toBe(1);
    expect(layer.stats.obstacleReports).toBe(1);
    f.focusPart = 'suspension-fr';
    layer.update(FX, f);
    expect(layer.stats.rebuilds).toBe(2);
    expect(layer.debug().cards.some((c) => c.kind === 'focus' && c.title === 'Front-right suspension')).toBe(true);
  });

  it('hides everything in the cabin and reports no obstacles; honours reduced motion', () => {
    const { layer, f, reports } = harness(buildCarRig('physical'));
    layer.update(FX, f);
    f.inCabin = true;
    layer.update(FX, f);
    expect(layer.debug().visible).toBe(false);
    expect(reports[reports.length - 1]).toEqual([]);
    f.inCabin = false;
    f.reduced = true;
    layer.update(FX, f);
    expect(layer.debug().reducedUniform).toBe(1);
  });

  it('frees its GPU resources and leaves the scene on dispose', () => {
    const { layer, f, scene } = harness(buildCarRig('physical'));
    layer.update(FX, f);
    const d = layer.debug();
    let fired = 0;
    for (const r of d.disposables) r.addEventListener('dispose', () => fired++);
    layer.dispose();
    expect(fired).toBe(d.disposables.length);
    expect(scene.getObjectByName('dtwin_effects')).toBeUndefined();
  });

  it('shows nothing without a rig', () => {
    const { layer, f } = harness(buildCarRig('physical'));
    f.rig = null;
    layer.update(FX, f);
    expect(layer.debug().visible).toBe(false);
  });
});
