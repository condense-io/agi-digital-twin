/**
 * The story effects layer (implements the frozen EffectsLayer contract, ../effectsApi.ts): part halos, isolation
 * hatches, flows, AR cards with leaders, the exterior dial-warning card and the focused part. One instance per
 * canvas. update() runs every frame and allocates nothing: the effect set is resolved only when the effects array,
 * the focused part or the rig changes; per frame it moves one root matrix, sets uniforms, projects ≤ 16 anchors,
 * places ≤ 6 cards and writes the DOM only where a rounded pixel changed.
 */
import * as THREE from 'three';
import type { EffectSpan, PartId } from '@/story/contracts';
import type { CarRig } from '@/three/car';
import type { EffectsFrame, EffectsHost, EffectsLayer, ObstacleRect } from '@/three/twin/effectsApi';
import type { Rect } from '@/three/twin/labelLayout';
import { ActiveSet, DASHES_PER_FLOW } from './active';
import { projectRigRect } from './carBox';
import { CARD_POOL, CardDom, estimateCard } from './cardDom';
import { FlowMesh, MarkerMesh } from './meshes';
import { placeCards, PLACE_DEFAULTS, type CardKind, type PlaceOptions } from './placement';

/** The stage chips (camera status, live source) live in the top 12 + 32 px; cards keep 8 px below them. */
export const CHIP_BAND_PX = 52;
/** Stage inset for cards (UI spec §4.7: 12 px on the twin). */
export const STAGE_INSET_PX = 12;
/** Reported obstacle rects are inflated by this much and re-reported only when a card leaves its reported rect. */
export const OBSTACLE_SLACK_PX = 6;

export interface EffectsStats {
  rebuilds: number;
  obstacleReports: number;
}

export interface EffectsDebugInfo {
  stats: EffectsStats;
  visible: boolean;
  markers: readonly { kind: number; part: PartId; tone: string; local: [number, number, number] }[];
  flowDashes: number;
  cards: readonly { kind: CardKind; title: string; shown: boolean; compact: boolean; x: number; y: number; w: number; h: number; ax: number; ay: number }[];
  carRect: Rect | null;
  bounds: Rect;
  reducedUniform: number;
  disposables: readonly { addEventListener(type: 'dispose', fn: () => void): void }[];
  root: THREE.Object3D;
}

const _v = new THREE.Vector3();

export class StoryEffectsLayer implements EffectsLayer {
  readonly stats: EffectsStats = { rebuilds: 0, obstacleReports: 0 };
  private readonly root = new THREE.Group();
  private readonly markers: MarkerMesh;
  private readonly flows: FlowMesh;
  private readonly active = new ActiveSet();
  private dom: CardDom | null = null;
  private lastEffects: readonly EffectSpan[] | null = null;
  private lastFocus: PartId | null = null;
  private lastRig: CarRig | null = null;
  private visible = false;
  private readonly car: Rect = { x0: 0, y0: 0, x1: 0, y1: 0 };
  private carOn = false;
  private readonly bounds: Rect = { x0: 0, y0: 0, x1: 0, y1: 0 };
  private readonly opts: PlaceOptions = { ...PLACE_DEFAULTS };
  private readonly reported: ObstacleRect[] = Array.from({ length: CARD_POOL }, () => ({ x0: 0, y0: 0, x1: 0, y1: 0 }));
  private reportedN = 0;
  private readonly reportList: ObstacleRect[] = [];
  private narrow = false;

  constructor(private readonly host: EffectsHost) {
    this.root.name = 'dtwin_effects';
    this.root.matrixAutoUpdate = false;
    this.markers = new MarkerMesh(this.root);
    this.flows = new FlowMesh(this.root);
    host.scene.add(this.root);
    this.root.visible = false;
  }

  setDom(el: HTMLElement | null): void {
    if (this.dom?.host === el) return;
    this.dom?.dispose();
    this.dom = el ? new CardDom(el) : null;
    for (let i = 0; i < this.active.cardCount; i++) this.active.cards[i]!.dirty = true;
  }

  update(effects: readonly EffectSpan[], f: EffectsFrame): void {
    const rig = f.rig;
    if (effects !== this.lastEffects || f.focusPart !== this.lastFocus || rig !== this.lastRig) {
      this.lastEffects = effects;
      this.lastFocus = f.focusPart;
      this.lastRig = rig;
      this.active.resolve(effects, f.focusPart, rig, f.now);
      this.markers.write(this.active.markers, this.active.markerCount);
      this.flows.write(this.active.flows, this.active.flowCount);
      this.stats.rebuilds++;
    }
    const a = this.active;
    const show = !!rig && !f.inCabin && (a.markerCount > 0 || a.flowCount > 0 || a.cardCount > 0);
    if (!show || !rig) {
      if (this.visible) {
        this.visible = false;
        this.root.visible = false;
        this.hideCards();
      }
      this.report(0);
      return;
    }
    if (!this.visible) {
      this.visible = true;
      this.root.visible = true;
    }
    // follow the body (pitch and roll included); the root sits at the scene root
    rig.body.updateWorldMatrix(true, false);
    this.root.matrix.copy(rig.body.matrixWorld);
    this.root.matrixWorldNeedsUpdate = true;
    this.markers.setVisible(true);
    this.flows.setVisible(true);
    this.markers.frame(f);
    this.flows.frame(f);
    this.cards(rig, f);
  }

  private cards(rig: CarRig, f: EffectsFrame): void {
    const a = this.active;
    const n = Math.min(a.cardCount, CARD_POOL);
    if (!n) {
      this.hideCards();
      this.report(0);
      return;
    }
    const W = f.width;
    const H = f.height;
    const narrow = W < 640;
    if (narrow !== this.narrow) {
      this.narrow = narrow;
      for (let i = 0; i < a.cardCount; i++) a.cards[i]!.dirty = true;
    }
    const b = this.bounds;
    b.x0 = STAGE_INSET_PX;
    b.y0 = CHIP_BAND_PX;
    b.x1 = Math.max(b.x0 + 40, W - STAGE_INSET_PX);
    b.y1 = Math.max(b.y0 + 28, H - STAGE_INSET_PX);
    this.opts.cap = W >= 900 ? 6 : W >= 640 ? 4 : 3;
    this.opts.maxLeader = narrow ? 140 : 220;
    this.carOn = projectRigRect(rig, f, this.car);
    const m = rig.body.matrixWorld;
    for (let i = 0; i < n; i++) {
      const c = a.cards[i]!;
      if (this.dom) this.dom.sync(i, c);
      if (c.dirty || c.wFull <= 0) {
        estimateCard(c, narrow);
        c.dirty = false;
      }
      _v.copy(c.local).applyMatrix4(m).project(f.camera);
      c.anchorOn = _v.z > -1 && _v.z < 1 && Math.abs(_v.x) <= 1.05 && Math.abs(_v.y) <= 1.05;
      c.ax = (_v.x * 0.5 + 0.5) * W;
      c.ay = (-_v.y * 0.5 + 0.5) * H;
    }
    placeCards(a.cards, n, this.carOn ? this.car : null, b, this.opts);
    let shown = 0;
    for (let i = 0; i < n; i++) if (a.cards[i]!.shown) shown++;
    if (this.dom) {
      this.dom.setReduced(f.reduced);
      for (let i = 0; i < CARD_POOL; i++) this.dom.place(i, i < n ? a.cards[i]! : null);
    }
    this.reportCards(n, shown);
  }

  private hideCards(): void {
    if (this.dom) for (let i = 0; i < CARD_POOL; i++) this.dom.place(i, null);
  }

  /** Report card rects (inflated) when a card appears, disappears or leaves its reported rect. */
  private reportCards(n: number, shown: number): void {
    const a = this.active;
    let changed = shown !== this.reportedN;
    if (!changed) {
      let k = 0;
      for (let i = 0; i < n; i++) {
        const c = a.cards[i]!;
        if (!c.shown) continue;
        const r = this.reported[k++]!;
        if (c.x < r.x0 || c.y < r.y0 || c.x + c.w > r.x1 || c.y + c.h > r.y1) {
          changed = true;
          break;
        }
      }
    }
    if (!changed) return;
    let k = 0;
    for (let i = 0; i < n; i++) {
      const c = a.cards[i]!;
      if (!c.shown) continue;
      const r = this.reported[k++]!;
      r.x0 = c.x - OBSTACLE_SLACK_PX;
      r.y0 = c.y - OBSTACLE_SLACK_PX;
      r.x1 = c.x + c.w + OBSTACLE_SLACK_PX;
      r.y1 = c.y + c.h + OBSTACLE_SLACK_PX;
    }
    this.report(k);
  }

  private report(count: number): void {
    if (count === 0 && this.reportedN === 0) return;
    this.reportedN = count;
    const list = this.reportList;
    list.length = 0;
    for (let i = 0; i < count; i++) list.push(this.reported[i]!);
    this.stats.obstacleReports++;
    this.host.setObstacles(list);
  }

  dispose(): void {
    this.root.removeFromParent();
    this.markers.dispose();
    this.flows.dispose();
    this.dom?.dispose();
    this.dom = null;
    if (this.reportedN) this.report(0);
  }

  /** Test and debugging view of the current state (allocates; never call per frame). */
  debug(): EffectsDebugInfo {
    const a = this.active;
    return {
      stats: { ...this.stats },
      visible: this.visible,
      markers: a.markers.slice(0, a.markerCount).map((m) => ({ kind: m.kind, part: m.part, tone: m.tone, local: [m.local.x, m.local.y, m.local.z] as [number, number, number] })),
      flowDashes: this.flows.geo.instanceCount,
      cards: a.cards.slice(0, a.cardCount).map((c) => ({ kind: c.kind, title: c.title, shown: c.shown, compact: c.compact, x: c.x, y: c.y, w: c.w, h: c.h, ax: c.ax, ay: c.ay })),
      carRect: this.carOn ? { ...this.car } : null,
      bounds: { ...this.bounds },
      reducedUniform: (this.markers.matFront.uniforms.uState!.value as THREE.Vector4).y,
      disposables: [this.markers.geo, this.markers.matBack, this.markers.matFront, this.flows.geo, this.flows.mat],
      root: this.root,
    };
  }

  static readonly dashesPerFlow = DASHES_PER_FLOW;
}

export function createStoryEffects(host: EffectsHost): StoryEffectsLayer {
  return new StoryEffectsLayer(host);
}
