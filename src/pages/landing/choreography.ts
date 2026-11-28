/**
 * Scroll choreography (async chunk): Lenis smooth scroll + GSAP ScrollTrigger.
 *
 * Scroll-TRIGGERED, time-DRIVEN. ScrollTrigger only measures where each stage section is: `story.u` holds
 * raw offsets (vh, no scrub, no tween), and a hysteresis resolver turns them into the active beat
 * (`story.beat`). Nothing here scrubs the stage: the 3D director sees the beat change and plays a
 * fixed-duration transition into it, so motion never stalls, stutters or lags behind the wheel.
 *
 * DOM beats follow the same resolver: `data-active` flips on the copy, the failure-card track glides to
 * its card on a timer, and the motion copy follows the timed brake → reverse → breaker sequence.
 *
 * Layout never depends on this chunk: sticky sections are CSS `position: sticky` with vh heights, so there
 * are no pin spacers and no layout shift when it attaches.
 */
import { gsap } from 'gsap';
import { ScrollTrigger } from 'gsap/ScrollTrigger';
import Lenis from 'lenis';
import 'lenis/dist/lenis.css';
import { STAGE_SECTIONS, rangeVh, story, type Rect, type StageSection } from './story';
import { beatList, motionPhase, resolveBeat, type BeatDef } from './beats';

gsap.registerPlugin(ScrollTrigger);

const clamp01 = (x: number) => Math.min(1, Math.max(0, x));
const nowS = () => performance.now() / 1000;
/** GSAP passes the rAF timestamp as the 4th ticker argument (2 / true on manual or wake ticks). */
const rafTime = (ts: number) => (ts > 2 ? ts : performance.now());

interface Section {
  id: StageSection;
  el: HTMLElement;
  order: number;
  beats: HTMLElement[];
  /** Number of DOM beats (`data-beat` values) in the section. */
  count: number;
  st: ScrollTrigger;
  /** DOM beat currently flagged `data-active`. */
  dom: number;
}

export function startChoreography(root: HTMLElement): () => void {
  const reduced = story.reducedMotion;
  const list = beatList(reduced);
  ScrollTrigger.config({ ignoreMobileResize: true });

  // ---- Lenis, on the GSAP ticker with vsync timestamps (its damping is frame-rate independent) ----
  let lenis: Lenis | null = null;
  const lenisTick: gsap.TickerCallback = (_t, _d, _f, ts) => lenis?.raf(rafTime(ts));
  if (!reduced) {
    lenis = new Lenis({ lerp: 0.1, smoothWheel: true, anchors: true, stopInertiaOnNavigate: true });
    lenis.on('scroll', ScrollTrigger.update);
    gsap.ticker.add(lenisTick);
    gsap.ticker.lagSmoothing(0);
  }

  const sections: Section[] = [];
  let track: Track | null = null;
  let flat = -1;
  let ready = false;

  /** Measure every section from the one scroll position, then resolve the beat (idempotent, cheap). */
  function sync() {
    if (!ready) return; // triggers may report while being created: wait for the full set
    const y = window.scrollY;
    for (const s of sections) {
      const a = s.st.start;
      const b = s.st.end;
      const p = b > a ? clamp01((y - a) / (b - a)) : y >= b ? 1 : 0;
      story.u[s.id] = p * rangeVh(s.id);
    }
    const next = resolveBeat(list, story.u, Math.max(0, flat));
    if (next === flat) return;
    const prev = flat >= 0 ? list[flat] : undefined;
    flat = next;
    enter(list[next]!, prev);
  }

  function enter(def: BeatDef, prev: BeatDef | undefined) {
    const b = story.beat;
    b.section = def.section;
    b.index = def.index;
    b.snap = prev === undefined;
    b.serial++;
    if (def.section === 'motion' && prev?.section !== 'motion') story.motionStart = nowS();
    const hero = def.section === 'hero';
    if (prev === undefined || (prev.section === 'hero') !== hero) heroCopy(hero, prev === undefined);
    paint();
    story.invalidate();
  }

  // The hero copy lifts away on a timer when the hero beat hands over (and returns with it), like every
  // other beat change — never scrubbed by the scroll. Deep links and refreshes set it without animating.
  // Opacity only (not autoAlpha): the <h1> stays in the accessibility tree while it is scrolled away.
  const heroEl = reduced ? null : root.querySelector<HTMLElement>('[data-hero-copy]');
  function heroCopy(on: boolean, snap: boolean) {
    if (!heroEl) return;
    const vars: gsap.TweenVars = { opacity: on ? 1 : 0, yPercent: on ? 0 : -6, overwrite: true };
    if (snap) gsap.set(heroEl, vars);
    else gsap.to(heroEl, { ...vars, duration: on ? 0.6 : 0.42, ease: on ? 'power2.out' : 'power2.in' });
  }

  /** DOM beat of a section: sections scrolled past hold their last beat, the ones ahead their first. */
  function paint() {
    const active = STAGE_SECTIONS.indexOf(story.beat.section);
    for (const s of sections) {
      if (s.order < active) setDom(s, s.count - 1);
      else if (s.order > active) setDom(s, 0);
      else setDom(s, domBeat(s.id, story.beat.index));
    }
  }

  function domBeat(id: StageSection, index: number): number {
    if (id === 'sensors') return Math.max(0, index - 1); // beat 0 is the x-ray overview
    if (id === 'motion' && !reduced) return motionPhase(nowS() - story.motionStart);
    return index;
  }

  function setDom(s: Section, d: number) {
    if (d === s.dom) return;
    s.dom = d;
    for (const n of s.beats) {
      const i = Number(n.dataset.beat);
      n.dataset.active = String(i === d);
      // beats already played: the failure track fades them out, so no card ever shows clipped on the left
      n.dataset.past = String(i < d);
    }
    if (s.id === 'failures') track?.go(d);
  }

  // The motion copy follows the timed sequence (the stage reads the same clock and table).
  let motionSection: Section | undefined;
  const sequenceTick = () => {
    if (reduced || !motionSection || story.beat.section !== 'motion') return;
    setDom(motionSection, motionPhase(nowS() - story.motionStart));
  };

  const ctx = gsap.context(() => {
    STAGE_SECTIONS.forEach((id, order) => {
      const el = root.querySelector<HTMLElement>(`[data-stage="${id}"]`);
      if (!el) return;
      const beats = Array.from(el.querySelectorAll<HTMLElement>('[data-beat]'));
      const count = beats.reduce((m, n) => Math.max(m, Number(n.dataset.beat) + 1), 1);
      if (id === 'failures') track = makeTrack(el, reduced);
      const st = ScrollTrigger.create({
        trigger: el,
        start: id === 'hero' ? 'top top' : 'top bottom',
        end: id === 'hero' ? 'bottom top' : id === 'cta' ? 'top top' : 'bottom bottom',
        onUpdate: sync,
        onRefresh: id === 'failures' ? () => track?.measure() : undefined,
      });
      sections.push({ id, el, order, beats, count, st, dom: -1 });
    });
    motionSection = sections.find((s) => s.id === 'motion');
  }, root);

  const remeasure = () => {
    measureSafeArea(sections);
    sync();
  };
  ScrollTrigger.addEventListener('refresh', remeasure);
  if (!reduced) gsap.ticker.add(sequenceTick);

  // Below-the-fold sections use content-visibility:auto, so their real height lands late: re-measure.
  let raf = 0;
  const ro = new ResizeObserver(() => {
    cancelAnimationFrame(raf);
    raf = requestAnimationFrame(() => ScrollTrigger.refresh());
  });
  ro.observe(root);
  void document.fonts?.ready.then(() => ScrollTrigger.refresh());

  root.dataset.story = 'on';
  story.linked = true;
  ready = true;
  measureSafeArea(sections);
  sync();

  return () => {
    ro.disconnect();
    cancelAnimationFrame(raf);
    ScrollTrigger.removeEventListener('refresh', remeasure);
    gsap.ticker.remove(sequenceTick);
    track?.reset();
    if (heroEl) {
      gsap.killTweensOf(heroEl);
      gsap.set(heroEl, { clearProps: 'opacity,visibility,transform' });
    }
    ctx.revert();
    gsap.ticker.remove(lenisTick);
    if (!reduced) gsap.ticker.lagSmoothing(500, 33); // GSAP's default: don't leak our global tweak
    lenis?.destroy();
    lenis = null;
    delete root.dataset.story;
    story.linked = false;
  };
}

/**
 * Where each section's stage region and text sit on screen while it is pinned: the stage slot
 * (`[data-region="stage"]`, the grid area the car and its labels are confined to) and the copy / rail blocks
 * (elements marked `data-obstacle`; a section without markers counts its headings, paragraphs and links).
 * Layout offsets, not client rects, so a GSAP transform in flight (the hero copy lifting away, the card track
 * gliding) never skews the measurement.
 */
function measureSafeArea(sections: readonly Section[]) {
  const safe = story.safe;
  const header = document.querySelector<HTMLElement>('header');
  safe.top = header ? header.offsetTop + header.offsetHeight : 0;
  safe.width = window.innerWidth;
  safe.height = window.innerHeight;
  for (const s of sections) {
    const panel = s.el.querySelector<HTMLElement>('.l-sticky') ?? s.el;
    const slot = s.el.querySelector<HTMLElement>('[data-region="stage"]');
    safe.stage[s.id] = slot ? layoutRect(slot, panel) : null;
    let marked = Array.from(s.el.querySelectorAll<HTMLElement>('[data-obstacle]'));
    const fallback = marked.length === 0;
    if (fallback) marked = Array.from(s.el.querySelectorAll<HTMLElement>('h2, p, a'));
    const rects: Rect[] = [];
    for (const el of marked) {
      const r = layoutRect(el, panel);
      if (r) rects.push(r);
    }
    if (fallback && rects.length) {
      // one block for the whole copy column
      const u = rects.reduce((a, b) => ({ x0: Math.min(a.x0, b.x0), y0: Math.min(a.y0, b.y0), x1: Math.max(a.x1, b.x1), y1: Math.max(a.y1, b.y1) }));
      rects.length = 0;
      rects.push(u);
    }
    safe.obstacles[s.id] = rects;
  }
  safe.version++;
}

/** An element's box within `panel` (px), from layout offsets; null when not rendered. */
function layoutRect(el: HTMLElement, panel: HTMLElement): Rect | null {
  if (el.offsetWidth < 1 || el.offsetHeight < 1) return null;
  let x = 0;
  let y = 0;
  let n: HTMLElement | null = el;
  while (n && n !== panel) {
    x += n.offsetLeft;
    y += n.offsetTop;
    const parent = n.offsetParent as HTMLElement | null;
    if (parent && parent !== panel && !panel.contains(parent)) {
      // the panel is not on the offset chain (not positioned): fall back to client rects
      const r = el.getBoundingClientRect();
      const p = panel.getBoundingClientRect();
      return { x0: Math.max(0, r.left), y0: r.top - p.top, x1: Math.min(window.innerWidth, r.right), y1: r.bottom - p.top };
    }
    n = parent;
  }
  return { x0: Math.max(0, x), y0: y, x1: Math.min(window.innerWidth, x + el.offsetWidth), y1: y + el.offsetHeight };
}

interface Track {
  measure(): void;
  go(card: number): void;
  reset(): void;
}

/**
 * The failure-card track (≥ 1280 px, UI spec §4.4) glides to the active card on a timer (expo out), never
 * with the scroll: the active card aligns with the copy start, played cards fade out (`data-past`) and the
 * next one peeks in under the rail's fade mask. Below 1280 px the cards share one grid cell (step 0), so
 * nothing moves and only the active card shows.
 */
function makeTrack(section: HTMLElement, reduced: boolean): Track | null {
  const track = section.querySelector<HTMLElement>('[data-track]');
  const wrap = section.querySelector<HTMLElement>('[data-track-wrap]');
  if (!track || !wrap) return null;
  let step = 0;
  let card = 0;
  const x = (i: number) => -i * step;
  return {
    measure() {
      wrap.style.overflowX = 'visible';
      const cards = track.children;
      const a = cards[0] as HTMLElement | undefined;
      const b = cards[1] as HTMLElement | undefined;
      step = a && b ? b.offsetLeft - a.offsetLeft : 0;
      gsap.killTweensOf(track);
      gsap.set(track, { x: x(card), force3D: true });
    },
    go(i) {
      card = i;
      if (reduced) gsap.set(track, { x: x(i), force3D: true, overwrite: true });
      else gsap.to(track, { x: x(i), duration: 1.0, ease: 'expo.out', force3D: true, overwrite: true });
    },
    reset() {
      gsap.killTweensOf(track);
      gsap.set(track, { clearProps: 'transform' });
      wrap.style.overflowX = '';
    },
  };
}
