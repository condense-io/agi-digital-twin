/**
 * Resolves the active EffectSpans (+ the focused part) into fixed pools of markers, flows and cards. Runs only when
 * the effect array, the focused part or the rig changes; allocation-free after construction (preallocated slots,
 * numeric keys, strings referenced from the specs).
 */
import * as THREE from 'three';
import type { TellTaleId } from '@/core/contracts';
import type { EffectSpan, EffectTone, PartId } from '@/story/contracts';
import { PART_IDS, PARTS } from '@/story/parts';
import { partAnchorLocal } from '@/three/car/partAnchor';
import type { CarRig } from '@/three/car';
import { moreText } from './dial';
import { newPlaceCard, type CardKind, type PlaceCard } from './placement';
import { TONE_RANK, TONE_WORD, TONE_GLYPH, type CardTone } from './tones';

export const MAX_MARKERS = 24;
export const MAX_FLOWS = 6;
export const DASHES_PER_FLOW = 16;
export const MAX_CARD_SLOTS = 16;

/** 0 halo (part-highlight, dial anchor), 1 isolated, 2 focus */
export type MarkerKind = 0 | 1 | 2;

export interface MarkerSlot {
  key: number;
  kind: MarkerKind;
  part: PartId;
  tone: CardTone;
  /** halo size factor (dial anchor 0.8, focus 1.15, else 1) */
  scale: number;
  /** wall time the marker first appeared (pulse start) */
  onset: number;
  local: THREE.Vector3;
}

export interface FlowSlot {
  from: PartId;
  to: PartId;
  tone: EffectTone;
  a: THREE.Vector3;
  b: THREE.Vector3;
  /** Bézier control point: the midpoint lifted by 0.35 m + 0.15 × the span */
  c: THREE.Vector3;
}

export interface CardSlot extends PlaceCard {
  key: number;
  tone: CardTone;
  glyph: string;
  word: string;
  code: string;
  lamp: TellTaleId | null;
  title: string;
  detail: string;
  /** the part the leader points at (null: a flow label at the flow midpoint) */
  anchorPart: PartId | null;
  /** anchor in car-local space */
  local: THREE.Vector3;
  /** content changed since the DOM last wrote it */
  dirty: boolean;
}

export const PART_INDEX: ReadonlyMap<PartId, number> = new Map(PART_IDS.map((p, i) => [p, i] as const));
const key = (kind: number, part: PartId): number => kind * 64 + PART_INDEX.get(part)!;
const DIAL_KEY = 9000;
const FLOW_KEY = 8000;

export class ActiveSet {
  readonly markers: MarkerSlot[] = [];
  markerCount = 0;
  readonly flows: FlowSlot[] = [];
  flowCount = 0;
  readonly cards: CardSlot[] = [];
  cardCount = 0;
  private readonly prevKeys = new Int32Array(MAX_MARKERS);
  private readonly prevOnsets = new Float64Array(MAX_MARKERS);
  private prevCount = 0;
  private readonly prevCardKeys = new Int32Array(MAX_CARD_SLOTS);
  private readonly prevCardSides: PlaceCard['side'][] = [];
  private prevCardCount = 0;
  private dialCount = 0;

  constructor() {
    for (let i = 0; i < MAX_MARKERS; i++) this.markers.push({ key: -1, kind: 0, part: 'hv-battery', tone: 'info', scale: 1, onset: 0, local: new THREE.Vector3() });
    for (let i = 0; i < MAX_FLOWS; i++) this.flows.push({ from: 'hv-battery', to: 'hv-battery', tone: 'info', a: new THREE.Vector3(), b: new THREE.Vector3(), c: new THREE.Vector3() });
    for (let i = 0; i < MAX_CARD_SLOTS; i++) {
      this.cards.push({ ...newPlaceCard(), key: -1, tone: 'info', glyph: '', word: '', code: '', lamp: null, title: '', detail: '', anchorPart: null, local: new THREE.Vector3(), dirty: true });
      this.prevCardSides.push('none');
    }
  }

  resolve(effects: readonly EffectSpan[], focus: PartId | null, rig: CarRig | null, now: number): void {
    // remember onsets and card sides by key
    this.prevCount = this.markerCount;
    for (let i = 0; i < this.markerCount; i++) {
      this.prevKeys[i] = this.markers[i]!.key;
      this.prevOnsets[i] = this.markers[i]!.onset;
    }
    this.prevCardCount = this.cardCount;
    for (let i = 0; i < this.cardCount; i++) {
      this.prevCardKeys[i] = this.cards[i]!.key;
      this.prevCardSides[i] = this.cards[i]!.side;
    }
    this.markerCount = 0;
    this.flowCount = 0;
    this.cardCount = 0;
    this.dialCount = 0;
    if (focus) {
      this.marker(2, focus, 'focus', 1.15, now);
      this.card('focus', key(2, focus), 90, 'focus', TONE_GLYPH.focus, TONE_WORD.focus, '', null, PARTS[focus].name, '', focus);
    }
    let dialRank = -1;
    let dial: EffectSpan | null = null;
    for (let i = 0; i < effects.length; i++) {
      const e = effects[i]!.effect;
      switch (e.kind) {
        case 'part-highlight':
          this.marker(0, e.part, e.tone, 1, now);
          if (e.label) this.card('tag', key(3, e.part), 50 + TONE_RANK[e.tone], e.tone, TONE_GLYPH[e.tone], TONE_WORD[e.tone], '', null, e.label, '', e.part);
          break;
        case 'part-isolated':
          this.marker(1, e.part, 'isolated', 1, now);
          if (e.label) this.card('tag', key(4, e.part), 60, 'isolated', TONE_GLYPH.isolated, TONE_WORD.isolated, '', null, e.label, '', e.part);
          break;
        case 'ar-callout':
          this.card('callout', key(5, e.part), 80 + TONE_RANK[e.tone], e.tone, TONE_GLYPH[e.tone], TONE_WORD[e.tone], '', null, e.title, e.detail ?? '', e.part);
          break;
        case 'flow':
          this.flow(e.from, e.to, e.tone, e.label ?? '');
          break;
        case 'dial-warning': {
          this.dialCount++;
          const r = TONE_RANK[e.tone];
          if (r >= dialRank) {
            dialRank = r;
            dial = effects[i]!;
          }
          break;
        }
      }
    }
    if (dial && dial.effect.kind === 'dial-warning') {
      const d = dial.effect;
      this.marker(0, 'instrument-cluster', d.tone, 0.8, now);
      this.card('dial', DIAL_KEY, 100, d.tone, TONE_GLYPH[d.tone], 'Cluster', this.dialCount > 1 ? moreText(this.dialCount - 1) : d.dtc ?? '', d.lamp ?? null, d.title, d.detail ?? '', 'instrument-cluster');
    }
    // anchors on this rig
    for (let i = 0; i < this.markerCount; i++) partAnchorLocal(this.markers[i]!.part, rig, this.markers[i]!.local);
    for (let i = 0; i < this.flowCount; i++) {
      const f = this.flows[i]!;
      partAnchorLocal(f.from, rig, f.a);
      partAnchorLocal(f.to, rig, f.b);
      const span = f.a.distanceTo(f.b);
      f.c.addVectors(f.a, f.b).multiplyScalar(0.5);
      f.c.y = Math.max(f.a.y, f.b.y) + 0.35 + 0.15 * span;
    }
    for (let i = 0; i < this.cardCount; i++) {
      const c = this.cards[i]!;
      if (c.anchorPart) partAnchorLocal(c.anchorPart, rig, c.local);
      else if (c.key >= FLOW_KEY && c.key < DIAL_KEY) {
        const f = this.flows[c.key - FLOW_KEY]!;
        // the flow label sits at the Bézier midpoint: 0.25 a + 0.5 c + 0.25 b
        c.local.copy(f.a).multiplyScalar(0.25).addScaledVector(f.c, 0.5).addScaledVector(f.b, 0.25);
      }
    }
    // priority order, stable (swaps references only): the DOM pool shows the first cards
    for (let i = 1; i < this.cardCount; i++) {
      const c = this.cards[i]!;
      let j = i;
      while (j > 0 && this.cards[j - 1]!.prio < c.prio) {
        this.cards[j] = this.cards[j - 1]!;
        j--;
      }
      this.cards[j] = c;
    }
  }

  private marker(kind: MarkerKind, part: PartId, tone: CardTone, scale: number, now: number): void {
    const k = key(kind, part);
    for (let i = 0; i < this.markerCount; i++) {
      const m = this.markers[i]!;
      if (m.key !== k) continue;
      if (kind === 0 && tone !== 'isolated' && tone !== 'focus' && m.tone !== 'isolated' && m.tone !== 'focus' && TONE_RANK[tone] > TONE_RANK[m.tone]) m.tone = tone;
      return;
    }
    if (this.markerCount >= MAX_MARKERS) return;
    const m = this.markers[this.markerCount++]!;
    m.key = k;
    m.kind = kind;
    m.part = part;
    m.tone = tone;
    m.scale = scale;
    m.onset = now;
    for (let i = 0; i < this.prevCount; i++)
      if (this.prevKeys[i] === k) {
        m.onset = this.prevOnsets[i]!;
        break;
      }
  }

  private flow(from: PartId, to: PartId, tone: EffectTone, label: string): void {
    for (let i = 0; i < this.flowCount; i++) {
      const f = this.flows[i]!;
      if (f.from === from && f.to === to) {
        if (TONE_RANK[tone] > TONE_RANK[f.tone]) f.tone = tone;
        return;
      }
    }
    if (this.flowCount >= MAX_FLOWS) return;
    const i = this.flowCount++;
    const f = this.flows[i]!;
    f.from = from;
    f.to = to;
    f.tone = tone;
    if (label) this.card('tag', FLOW_KEY + i, 40 + TONE_RANK[tone], tone, TONE_GLYPH[tone], TONE_WORD[tone], '', null, label, '', null);
  }

  private card(kind: CardKind, k: number, prio: number, tone: CardTone, glyph: string, word: string, code: string, lamp: TellTaleId | null, title: string, detail: string, part: PartId | null): void {
    for (let i = 0; i < this.cardCount; i++) {
      const c = this.cards[i]!;
      if (c.key !== k) continue;
      if (prio > c.prio) this.fill(c, kind, prio, tone, glyph, word, code, lamp, title, detail);
      return;
    }
    if (this.cardCount >= MAX_CARD_SLOTS) return;
    const c = this.cards[this.cardCount++]!;
    c.key = k;
    c.prevSide = 'none';
    for (let i = 0; i < this.prevCardCount; i++)
      if (this.prevCardKeys[i] === k) {
        c.prevSide = this.prevCardSides[i]!;
        break;
      }
    this.fill(c, kind, prio, tone, glyph, word, code, lamp, title, detail);
    c.anchorPart = part;
  }

  private fill(c: CardSlot, kind: CardKind, prio: number, tone: CardTone, glyph: string, word: string, code: string, lamp: TellTaleId | null, title: string, detail: string): void {
    if (c.kind !== kind || c.tone !== tone || c.glyph !== glyph || c.word !== word || c.code !== code || c.lamp !== lamp || c.title !== title || c.detail !== detail) c.dirty = true;
    c.kind = kind;
    c.prio = prio;
    c.tone = tone;
    c.glyph = glyph;
    c.word = word;
    c.code = code;
    c.lamp = lamp;
    c.title = title;
    c.detail = detail;
  }
}
