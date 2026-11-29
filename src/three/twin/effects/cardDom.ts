/**
 * The AR cards' DOM (inside the element StageOverlay registers): a fixed pool of card elements and SVG leaders.
 * Content is written only when it changes (then measured once, full and compact); positions move by transform
 * only when the rounded pixel changes; nothing is created per frame. All text goes through textContent.
 */
import type { TellTaleId } from '@/core/contracts';
import { TELL_TALE_GLYPHS } from '@/ui/tellTaleGlyphs';
import type { CardSlot } from './active';

const SVG_NS = 'http://www.w3.org/2000/svg';
export const CARD_POOL = 6;

interface CardEl {
  root: HTMLDivElement;
  glyph: HTMLSpanElement;
  lamp: SVGSVGElement;
  word: HTMLSpanElement;
  code: HTMLSpanElement;
  title: HTMLDivElement;
  detail: HTMLDivElement;
  line: SVGLineElement;
  dot: SVGCircleElement;
  lampId: TellTaleId | null;
  /** content last written (compared by reference: no string building) */
  kind: string;
  glyphText: string;
  wordText: string;
  codeText: string;
  titleText: string;
  detailText: string;
  shown: boolean;
  compact: boolean;
  x: number;
  y: number;
  leader: boolean;
  lx1: number;
  ly1: number;
  lx2: number;
  ly2: number;
  tone: string;
}

function span(cls: string): HTMLSpanElement {
  const s = document.createElement('span');
  s.className = cls;
  return s;
}

export class CardDom {
  private readonly els: CardEl[] = [];
  private readonly svg: SVGSVGElement;
  private reduced: boolean | null = null;

  constructor(readonly host: HTMLElement) {
    this.svg = document.createElementNS(SVG_NS, 'svg');
    this.svg.setAttribute('class', 'q-dtwin-leaders');
    this.svg.setAttribute('aria-hidden', 'true');
    host.appendChild(this.svg);
    for (let i = 0; i < CARD_POOL; i++) {
      const root = document.createElement('div');
      root.className = 'q-dtwin-card';
      root.style.display = 'none';
      const kicker = document.createElement('div');
      kicker.className = 'q-dtwin-card-kicker';
      const glyph = span('q-dtwin-card-glyph');
      const lamp = document.createElementNS(SVG_NS, 'svg');
      lamp.setAttribute('class', 'q-dtwin-card-lamp');
      lamp.setAttribute('viewBox', '0 0 24 24');
      lamp.setAttribute('aria-hidden', 'true');
      lamp.style.display = 'none';
      const word = span('q-dtwin-card-word');
      const code = span('q-dtwin-card-code');
      kicker.append(glyph, lamp, word, code);
      const title = document.createElement('div');
      title.className = 'q-dtwin-card-title';
      const detail = document.createElement('div');
      detail.className = 'q-dtwin-card-detail';
      root.append(kicker, title, detail);
      host.appendChild(root);
      const line = document.createElementNS(SVG_NS, 'line');
      const dot = document.createElementNS(SVG_NS, 'circle');
      dot.setAttribute('r', '3');
      line.style.display = dot.style.display = 'none';
      this.svg.append(line, dot);
      this.els.push({ root, glyph, lamp, word, code, title, detail, line, dot, lampId: null, kind: '', glyphText: '', wordText: '', codeText: '', titleText: '', detailText: '', shown: false, compact: false, x: NaN, y: NaN, leader: false, lx1: NaN, ly1: NaN, lx2: NaN, ly2: NaN, tone: '' });
    }
  }

  setReduced(on: boolean): void {
    if (on === this.reduced) return;
    this.reduced = on;
    this.host.dataset.reduced = on ? 'true' : 'false';
  }

  /**
   * Make element i show card c: rewrite and re-measure (full and compact) only when its content differs from what
   * the element shows, or c.dirty (the layout width class changed). Sizes are stored on the card.
   */
  sync(i: number, c: CardSlot): void {
    const e = this.els[i]!;
    if (!c.dirty && e.kind === c.kind && e.tone === c.tone && e.glyphText === c.glyph && e.wordText === c.word && e.codeText === c.code && e.titleText === c.title && e.detailText === c.detail && e.lampId === c.lamp) return;
    e.kind = c.kind;
    e.glyphText = c.glyph;
    e.wordText = c.word;
    e.codeText = c.code;
    e.titleText = c.title;
    e.detailText = c.detail;
    e.root.dataset.kind = c.kind;
    e.root.dataset.tone = c.tone;
    e.line.dataset.tone = c.tone;
    e.dot.dataset.tone = c.tone;
    e.tone = c.tone;
    e.glyph.textContent = c.glyph;
    e.word.textContent = c.word;
    e.code.textContent = c.code;
    e.code.style.display = c.code ? '' : 'none';
    e.title.textContent = c.title;
    e.detail.textContent = c.detail;
    e.detail.style.display = c.detail ? '' : 'none';
    if (c.lamp !== e.lampId) {
      e.lampId = c.lamp;
      while (e.lamp.firstChild) e.lamp.firstChild.remove();
      if (c.lamp) {
        const g = TELL_TALE_GLYPHS[c.lamp];
        for (const d of g.strokes) {
          const p = document.createElementNS(SVG_NS, 'path');
          p.setAttribute('d', d);
          e.lamp.appendChild(p);
        }
        for (const [cx, cy] of g.dots ?? []) {
          const dot = document.createElementNS(SVG_NS, 'circle');
          dot.setAttribute('cx', String(cx));
          dot.setAttribute('cy', String(cy));
          dot.setAttribute('r', '1.05');
          e.lamp.appendChild(dot);
        }
        if (g.text) {
          const t = document.createElementNS(SVG_NS, 'text');
          t.setAttribute('x', String(g.text.x));
          t.setAttribute('y', String(g.text.y));
          t.setAttribute('font-size', String(g.text.size));
          t.setAttribute('text-anchor', 'middle');
          t.textContent = g.text.s;
          e.lamp.appendChild(t);
        }
      }
      e.lamp.style.display = c.lamp ? '' : 'none';
    }
    // measure both variants once per content change (the layer is contain: strict, so this stays local)
    const wasShown = e.root.style.display !== 'none';
    e.root.style.visibility = 'hidden';
    e.root.style.display = '';
    e.root.dataset.compact = 'false';
    const wf = e.root.offsetWidth;
    const hf = e.root.offsetHeight;
    e.root.dataset.compact = 'true';
    const wc = e.root.offsetWidth;
    const hc = e.root.offsetHeight;
    e.root.dataset.compact = e.compact ? 'true' : 'false';
    e.root.style.visibility = '';
    if (!wasShown) e.root.style.display = 'none';
    if (wf > 0 && hf > 0) {
      c.wFull = wf;
      c.hFull = hf;
      c.wCompact = wc;
      c.hCompact = hc;
    } else c.wFull = 0; // not measurable (overlay hidden): the layer estimates
    c.dirty = false;
  }

  /** Show slot i at its placed position with its leader, or hide it. */
  place(i: number, c: CardSlot | null): void {
    const e = this.els[i]!;
    if (!c || !c.shown) {
      if (e.shown) {
        e.root.style.display = 'none';
        e.line.style.display = 'none';
        e.dot.style.display = 'none';
        e.shown = false;
        e.leader = false;
      }
      return;
    }
    if (!e.shown) {
      e.root.style.display = '';
      e.shown = true;
    }
    if (c.compact !== e.compact) {
      e.compact = c.compact;
      e.root.dataset.compact = c.compact ? 'true' : 'false';
    }
    const x = Math.round(c.x);
    const y = Math.round(c.y);
    if (x !== e.x || y !== e.y) {
      e.x = x;
      e.y = y;
      e.root.style.transform = `translate3d(${x}px, ${y}px, 0)`;
    }
    const ldx = c.lx - c.ax;
    const ldy = c.ly - c.ay;
    const lead = Number.isFinite(c.lx) && ldx * ldx + ldy * ldy > 36;
    if (lead !== e.leader) {
      e.leader = lead;
      e.line.style.display = e.dot.style.display = lead ? '' : 'none';
    }
    if (!lead) return;
    const a = Math.round(c.ax * 2) / 2;
    const b = Math.round(c.ay * 2) / 2;
    const cx = Math.round(c.lx * 2) / 2;
    const cy = Math.round(c.ly * 2) / 2;
    if (a !== e.lx1) {
      e.line.setAttribute('x1', String((e.lx1 = a)));
      e.dot.setAttribute('cx', String(a));
    }
    if (b !== e.ly1) {
      e.line.setAttribute('y1', String((e.ly1 = b)));
      e.dot.setAttribute('cy', String(b));
    }
    if (cx !== e.lx2) e.line.setAttribute('x2', String((e.lx2 = cx)));
    if (cy !== e.ly2) e.line.setAttribute('y2', String((e.ly2 = cy)));
  }

  dispose(): void {
    for (const e of this.els) e.root.remove();
    this.els.length = 0;
    this.svg.remove();
    delete this.host.dataset.reduced;
  }
}

/** Card size without a DOM (tests, hidden overlay): deterministic estimate from the text lengths. */
export function estimateCard(c: CardSlot, narrow: boolean): void {
  if (c.kind === 'tag' || c.kind === 'focus') {
    c.wFull = c.wCompact = Math.min(232, Math.ceil(30 + 6.6 * c.title.length));
    c.hFull = c.hCompact = 22;
    return;
  }
  const full = narrow ? 200 : 240;
  const lines = (text: string, width: number, px: number) => (text ? Math.ceil((text.length * px) / (width - 26)) : 0);
  const wide = (text: string, width: number, px: number) => Math.min(width, Math.ceil(26 + text.length * px));
  c.wFull = Math.max(wide(c.title, full, 7), wide(c.detail, full, 6.2), 120);
  c.hFull = 18 + 16 + 20 * lines(c.title, full, 7) + 16 * lines(c.detail, full, 6.2);
  c.wCompact = Math.max(wide(c.title, 180, 7) + 18, 90);
  c.hCompact = 18 + 20 * lines(c.title, 180 - 18, 7);
}
