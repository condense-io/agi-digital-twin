/**
 * Imperative DOM overlay for the viewport (no React re-renders per frame): hotspot labels with leader lines,
 * the next-feature tag, the hover tooltip, the cabin hint and the dip-to-black used for reduced-motion cuts.
 * All text goes through textContent.
 *
 * Per frame: begin() → label(content) for each label (returns a slot; its size is measured only when its
 * text changes) → move() / leader() once the layout is known → end() hides unused slots.
 */
export interface LabelContent {
  key: string;
  glyph: string;
  color: string;
  text: string;
  sub?: string;
  tone?: 'sensor' | 'feature';
}

/** Content plus position, for a label that needs no layout. */
export interface LabelSpec extends LabelContent {
  x: number;
  y: number;
}

interface LabelEl {
  root: HTMLDivElement;
  glyph: HTMLSpanElement;
  text: HTMLSpanElement;
  sub: HTMLSpanElement;
  /** last content written (compared field by field: no per-frame string building) */
  c: { glyph: string; color: string; text: string; sub: string; tone: string };
  w: number;
  h: number;
  x: number;
  y: number;
}

interface LeaderEl {
  line: SVGLineElement;
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  color: string;
  shown: boolean;
}

const SVG_NS = 'http://www.w3.org/2000/svg';

export class Overlay {
  private pool: LabelEl[] = [];
  private used = 0;
  private leaders: LeaderEl[] = [];
  private leadersUsed = 0;
  private svg: SVGSVGElement;

  constructor(
    readonly labels: HTMLDivElement,
    readonly tooltip: HTMLDivElement,
    readonly hint: HTMLDivElement,
    readonly dip: HTMLDivElement,
  ) {
    this.svg = document.createElementNS(SVG_NS, 'svg');
    this.svg.setAttribute('class', 'twin-leaders');
    this.svg.setAttribute('aria-hidden', 'true');
    labels.prepend(this.svg);
  }

  begin() {
    this.used = 0;
    this.leadersUsed = 0;
  }

  /** Take the next label slot and give it this content (DOM touched only when the content changed). */
  label(spec: LabelContent): number {
    let el = this.pool[this.used];
    if (!el) {
      const root = document.createElement('div');
      root.className = 'twin-label';
      const glyph = document.createElement('span');
      glyph.className = 'twin-label-glyph';
      const text = document.createElement('span');
      text.className = 'twin-label-text';
      const sub = document.createElement('span');
      sub.className = 'twin-label-sub';
      root.append(glyph, text, sub);
      this.labels.appendChild(root);
      el = { root, glyph, text, sub, c: { glyph: '', color: '', text: '', sub: '', tone: '' }, w: 0, h: 0, x: NaN, y: NaN };
      this.pool.push(el);
    }
    const i = this.used++;
    if (el.root.style.display === 'none') el.root.style.display = '';
    const c = el.c;
    const sub = spec.sub ?? '';
    const tone = spec.tone ?? 'sensor';
    if (c.glyph !== spec.glyph || c.color !== spec.color || c.text !== spec.text || c.sub !== sub || c.tone !== tone) {
      c.glyph = spec.glyph;
      c.color = spec.color;
      c.text = spec.text;
      c.sub = sub;
      c.tone = tone;
      el.glyph.textContent = spec.glyph;
      el.glyph.style.color = spec.color;
      el.text.textContent = spec.text;
      el.sub.textContent = sub;
      el.sub.style.display = sub ? '' : 'none';
      el.root.dataset.tone = tone;
      // measured once per content change (the labels layer is `contain: strict`, so this stays local)
      el.w = el.root.offsetWidth || estimateWidth(spec);
      el.h = el.root.offsetHeight || 20;
    }
    return i;
  }

  size(i: number): { w: number; h: number } {
    const el = this.pool[i]!;
    return { w: el.w, h: el.h };
  }

  move(i: number, x: number, y: number) {
    const el = this.pool[i]!;
    const rx = Math.round(x);
    const ry = Math.round(y);
    if (rx === el.x && ry === el.y) return;
    el.x = rx;
    el.y = ry;
    el.root.style.transform = `translate3d(${rx}px, ${ry}px, 0)`;
  }

  /** Place content and position in one call (labels that need no layout, e.g. the road-feature tag). */
  place(spec: LabelSpec): number {
    const i = this.label(spec);
    this.move(i, spec.x, spec.y);
    return i;
  }

  /** A thin leader line from (x1, y1) to (x2, y2). */
  leader(x1: number, y1: number, x2: number, y2: number, color: string) {
    let el = this.leaders[this.leadersUsed];
    if (!el) {
      const line = document.createElementNS(SVG_NS, 'line');
      this.svg.appendChild(line);
      el = { line, x1: NaN, y1: NaN, x2: NaN, y2: NaN, color: '', shown: true };
      this.leaders.push(el);
    }
    this.leadersUsed++;
    // half-pixel steps: sub-pixel jitter never touches the DOM
    const a = Math.round(x1 * 2) / 2;
    const b = Math.round(y1 * 2) / 2;
    const c = Math.round(x2 * 2) / 2;
    const d = Math.round(y2 * 2) / 2;
    const l = el.line;
    if (!el.shown) {
      l.style.display = '';
      el.shown = true;
    }
    if (a !== el.x1) l.setAttribute('x1', String((el.x1 = a)));
    if (b !== el.y1) l.setAttribute('y1', String((el.y1 = b)));
    if (c !== el.x2) l.setAttribute('x2', String((el.x2 = c)));
    if (d !== el.y2) l.setAttribute('y2', String((el.y2 = d)));
    if (color !== el.color) l.setAttribute('stroke', (el.color = color));
  }

  end() {
    for (let i = this.used; i < this.pool.length; i++) {
      const el = this.pool[i]!;
      if (el.root.style.display !== 'none') el.root.style.display = 'none';
    }
    for (let i = this.leadersUsed; i < this.leaders.length; i++) {
      const el = this.leaders[i]!;
      if (el.shown) {
        el.line.style.display = 'none';
        el.shown = false;
      }
    }
  }

  /** Hide one label slot this frame (it found no free place: no fit, no label). */
  hide(i: number) {
    const el = this.pool[i];
    if (el && el.root.style.display !== 'none') el.root.style.display = 'none';
  }

  /** Labels fade out while the camera is in flight and back in once it settles (CSS on the layer). */
  setFlight(on: boolean) {
    if (on) this.labels.dataset.flight = 'true';
    else delete this.labels.dataset.flight;
  }

  setDip(a: number) {
    const v = a.toFixed(3);
    if (this.dip.style.opacity !== v) this.dip.style.opacity = v;
  }

  dispose() {
    for (const el of this.pool) el.root.remove();
    this.pool = [];
    this.svg.remove();
    this.leaders = [];
  }
}

/** Fallback size when the label cannot be measured (11 px monospace ≈ 6.6 px per character). */
function estimateWidth(spec: LabelContent): number {
  const chars = spec.glyph.length + spec.text.length + (spec.sub?.length ?? 0);
  return Math.round(chars * 6.6 + 14 + 12 + 2);
}
