import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  COLLAPSE_DRAG_PX,
  dragResize,
  fitPanels,
  initialPanel,
  KEY_STEP_LARGE_PX,
  KEY_STEP_PX,
  panelReducer,
  parsePanelState,
  placePopover,
  separatorKey,
  sheetKey,
  sheetSnaps,
  snapIndex,
  type Box,
  type PanelAction,
  type PanelBounds,
  type PanelState,
} from '@/ui/panels/layout';
import { LAYOUT_PREFIX, readStored, writeStored } from '@/ui/panels/storage';

const B: PanelBounds = { min: 240, max: 520, initial: 280, rail: 44 };
const run = (s: PanelState, ...acts: PanelAction[]) => acts.reduce((x, a) => panelReducer(x, a, B), s);

describe('docked panel state (collapse, maximise, resize bounds)', () => {
  it('starts at its initial size, expanded and not maximised', () => {
    expect(initialPanel(B)).toEqual({ size: 280, collapsed: false, maximised: false });
    expect(initialPanel(B, true).collapsed).toBe(true);
    expect(initialPanel({ ...B, initial: 999 }).size).toBe(520); // clamped
  });

  it('never resizes outside [min, max], and resizing a collapsed panel expands it', () => {
    const s = initialPanel(B);
    expect(run(s, { type: 'resize', size: 10 }).size).toBe(240);
    expect(run(s, { type: 'resize', size: 9000 }).size).toBe(520);
    expect(run(s, { type: 'resizeBy', delta: -1000 }).size).toBe(240);
    expect(run(s, { type: 'resizeBy', delta: 1000 }).size).toBe(520);
    expect(run(s, { type: 'resize', size: 333.6 }).size).toBe(334);
    const c = run(s, { type: 'collapse' });
    expect(c.collapsed).toBe(true);
    const grown = run(c, { type: 'resizeBy', delta: 16 });
    expect(grown).toEqual({ size: 256, collapsed: false, maximised: false });
  });

  it('collapse and maximise are exclusive, and the size survives both', () => {
    const s = run(initialPanel(B), { type: 'resize', size: 400 });
    const m = run(s, { type: 'maximise' });
    expect(m).toEqual({ size: 400, collapsed: false, maximised: true });
    const c = run(m, { type: 'collapse' });
    expect(c).toEqual({ size: 400, collapsed: true, maximised: false });
    const m2 = run(c, { type: 'toggleMaximise' });
    expect(m2).toEqual({ size: 400, collapsed: false, maximised: true });
    expect(run(m2, { type: 'toggleMaximise' })).toEqual({ size: 400, collapsed: false, maximised: false });
    expect(run(c, { type: 'toggleCollapse' }).collapsed).toBe(false);
    expect(run(s, { type: 'toggleCollapse' }).collapsed).toBe(true);
    expect(run(m2, { type: 'reset' })).toEqual(initialPanel(B));
  });
});

describe('resize handle: keyboard (window-splitter pattern) and pointer', () => {
  it('a left panel grows with ArrowRight, a right panel with ArrowLeft, a bottom panel with ArrowUp', () => {
    expect(separatorKey('ArrowRight', false, 'left', B)).toEqual({ type: 'resizeBy', delta: KEY_STEP_PX });
    expect(separatorKey('ArrowLeft', false, 'left', B)).toEqual({ type: 'resizeBy', delta: -KEY_STEP_PX });
    expect(separatorKey('ArrowLeft', false, 'right', B)).toEqual({ type: 'resizeBy', delta: KEY_STEP_PX });
    expect(separatorKey('ArrowRight', true, 'right', B)).toEqual({ type: 'resizeBy', delta: -KEY_STEP_LARGE_PX });
    expect(separatorKey('ArrowUp', false, 'bottom', B)).toEqual({ type: 'resizeBy', delta: KEY_STEP_PX });
    expect(separatorKey('ArrowDown', true, 'bottom', B)).toEqual({ type: 'resizeBy', delta: -KEY_STEP_LARGE_PX });
  });

  it('Home / End go to the bounds, Enter collapses or restores, other keys stay with the page', () => {
    expect(separatorKey('Home', false, 'left', B)).toEqual({ type: 'resize', size: 240 });
    expect(separatorKey('End', false, 'right', B)).toEqual({ type: 'resize', size: 520 });
    expect(separatorKey('Enter', false, 'left', B)).toEqual({ type: 'toggleCollapse' });
    expect(separatorKey('ArrowUp', false, 'left', B)).toBeNull(); // a vertical splitter ignores Up / Down
    expect(separatorKey('ArrowLeft', false, 'bottom', B)).toBeNull();
    expect(separatorKey('a', false, 'left', B)).toBeNull();
    expect(separatorKey(' ', false, 'left', B)).toBeNull();
  });

  it('keyboard steps from the bounds stay inside them', () => {
    let s = initialPanel(B);
    for (let i = 0; i < 100; i++) s = panelReducer(s, separatorKey('ArrowRight', true, 'left', B)!, B);
    expect(s.size).toBe(520);
    for (let i = 0; i < 100; i++) s = panelReducer(s, separatorKey('ArrowLeft', false, 'left', B)!, B);
    expect(s.size).toBe(240);
  });

  it('a drag resizes within bounds, and a drag far below the minimum folds the panel to its rail', () => {
    expect(dragResize(280, 60, 1, B)).toEqual({ type: 'resize', size: 340 });
    expect(dragResize(280, 60, -1, B)).toEqual({ type: 'resize', size: 220 }); // the reducer clamps it to 240
    expect(panelReducer(initialPanel(B), dragResize(280, 60, -1, B), B).size).toBe(240);
    expect(dragResize(280, -(280 - 240 + COLLAPSE_DRAG_PX + 1), 1, B)).toEqual({ type: 'collapse' });
    expect(dragResize(340, 120, -1, B).type).toBe('resize');
  });
});

describe('fitting side panels around the stage (no overlap from 360 to 1920 px)', () => {
  const left = { state: initialPanel(B), bounds: B, priority: 1 };
  const RB: PanelBounds = { min: 300, max: 640, initial: 340, rail: 44 };
  const right = { state: initialPanel(RB), bounds: RB, priority: 2 };

  it('keeps stored sizes when there is room', () => {
    expect(fitPanels(1440, 420, [left, right])).toEqual({ widths: [280, 340], forcedCollapsed: [false, false] });
  });

  it('shrinks the lower-priority panel first, then folds panels to rails, never squeezing the centre', () => {
    const big = [
      { ...left, state: { ...left.state, size: 520 } },
      { ...right, state: { ...right.state, size: 640 } },
    ];
    for (let total = 360; total <= 1920; total += 8) {
      const f = fitPanels(total, 420, big);
      const centre = total - f.widths[0]! - f.widths[1]!;
      const allRails = f.widths.every((w, i) => w === big[i]!.bounds.rail);
      expect(centre >= 420 || allRails, `total ${total}: centre ${centre}`).toBe(true);
      f.widths.forEach((w, i) => {
        const b = big[i]!.bounds;
        expect(w === b.rail || (w >= b.min && w <= b.max), `total ${total}: panel ${i} width ${w}`).toBe(true);
      });
    }
    const at1024 = fitPanels(1024, 420, big);
    expect(at1024.widths[1]).toBeGreaterThan(at1024.widths[0]!); // the inspector (priority 2) keeps more room
    expect(fitPanels(900, 420, big).forcedCollapsed).toEqual([true, false]);
  });

  it('a collapsed panel counts as its rail', () => {
    const f = fitPanels(1024, 420, [{ ...left, state: { ...left.state, collapsed: true } }, right]);
    expect(f.widths).toEqual([44, 340]);
  });
});

describe('bottom sheet snap points (phones)', () => {
  it('peek, about half and about 90 % of the viewport', () => {
    expect(sheetSnaps(844, 74)).toEqual([74, 422, 760]);
    expect(sheetSnaps(300, 74)).toEqual([74, 150, 270]);
    expect(sheetSnaps(120, 74)).toEqual([74, 108]); // too short for a distinct half: one open snap
  });

  it('settles on the nearest snap, or one further when flung', () => {
    const snaps = [74, 422, 760];
    expect(snapIndex(80, snaps)).toBe(0);
    expect(snapIndex(300, snaps)).toBe(1);
    expect(snapIndex(700, snaps)).toBe(2);
    expect(snapIndex(300, snaps, 1.2)).toBe(1); // fling up from between peek and half → half
    expect(snapIndex(430, snaps, 1.2)).toBe(2);
    expect(snapIndex(430, snaps, -1.2)).toBe(1);
    expect(snapIndex(420, snaps, -1.2)).toBe(0);
    expect(snapIndex(760, snaps, 2)).toBe(2);
  });

  it('keyboard: Up / Down step, Home / End jump, Enter toggles between peek and the last open snap', () => {
    expect(sheetKey('ArrowUp', 0, 3, 1)).toBe(1);
    expect(sheetKey('ArrowUp', 2, 3, 1)).toBe(2);
    expect(sheetKey('ArrowDown', 1, 3, 1)).toBe(0);
    expect(sheetKey('Home', 2, 3, 1)).toBe(0);
    expect(sheetKey('End', 0, 3, 1)).toBe(2);
    expect(sheetKey('Enter', 0, 3, 2)).toBe(2);
    expect(sheetKey('Enter', 2, 3, 2)).toBe(0);
    expect(sheetKey('x', 0, 3, 1)).toBeNull();
  });
});

describe('collision-aware popover placement', () => {
  const win: Box = { left: 0, top: 0, right: 1280, bottom: 720 };
  const inside = (p: { left: number; top: number }, w: number, h: number, b: Box, m = 8) =>
    p.left >= b.left + m - 0.5 && p.top >= b.top + m - 0.5 && p.left + w <= b.right - m + 0.5 && p.top + h <= b.bottom - m + 0.5;

  it('opens below when there is room, centred on the anchor', () => {
    const p = placePopover({ left: 600, top: 100, right: 640, bottom: 134 }, { w: 340, h: 300 }, win);
    expect(p.side).toBe('bottom');
    expect(p.top).toBe(142);
    expect(p.left).toBe(450);
  });

  it('flips above near the bottom edge and shifts inside near the side edges', () => {
    const p = placePopover({ left: 1250, top: 660, right: 1270, bottom: 690 }, { w: 340, h: 300 }, win);
    expect(p.side).toBe('top');
    expect(inside(p, 340, 300, win)).toBe(true);
    const q = placePopover({ left: 2, top: 100, right: 30, bottom: 130 }, { w: 340, h: 200 }, win);
    expect(q.left).toBe(8);
  });

  it('caps the height to the room on its side (the content scrolls) instead of leaving the window', () => {
    const p = placePopover({ left: 600, top: 300, right: 640, bottom: 330 }, { w: 340, h: 2000 }, win);
    expect(p.maxHeight).toBeLessThanOrEqual(720 - 8 - 338);
    expect(p.top + Math.min(2000, p.maxHeight)).toBeLessThanOrEqual(712);
  });

  it('stays inside a boundary for random anchors and sizes', () => {
    let seed = 3;
    const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
    for (let i = 0; i < 500; i++) {
      const W = 360 + rnd() * 1560;
      const H = 500 + rnd() * 500;
      const b: Box = { left: 0, top: 0, right: W, bottom: H };
      const ax = rnd() * (W - 40);
      const ay = rnd() * (H - 30);
      const size = { w: 120 + rnd() * 300, h: 60 + rnd() * 500 };
      const p = placePopover({ left: ax, top: ay, right: ax + 36, bottom: ay + 28 }, size, b, { side: rnd() < 0.5 ? 'bottom' : 'top' });
      const w = Math.min(size.w, p.maxWidth);
      const h = Math.min(size.h, p.maxHeight);
      expect(inside(p, w, h, b), `case ${i}`).toBe(true);
      // never over its anchor
      const overlap = p.left < ax + 36 && ax < p.left + w && p.top < ay + 28 && ay < p.top + h;
      expect(overlap, `case ${i} covers its anchor`).toBe(false);
    }
  });
});

describe('layout memory (localStorage, every access guarded)', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('validates what it reads and never restores "maximised"', () => {
    const fb = initialPanel(B);
    expect(parsePanelState({ size: 400, collapsed: true, maximised: true }, B, fb)).toEqual({ size: 400, collapsed: true, maximised: false });
    expect(parsePanelState({ size: 99999 }, B, fb).size).toBe(520);
    expect(parsePanelState({ size: 'wide', collapsed: 'yes' }, B, fb)).toEqual(fb);
    expect(parsePanelState(null, B, fb)).toEqual(fb);
    expect(parsePanelState('garbage', B, fb)).toEqual(fb);
  });

  it('round-trips through storage, and survives storage that throws or is missing', () => {
    const mem = new Map<string, string>();
    vi.stubGlobal('window', { localStorage: { getItem: (k: string) => mem.get(k) ?? null, setItem: (k: string, v: string) => void mem.set(k, v) } });
    writeStored('twin.wide.left', { size: 300, collapsed: false });
    expect(mem.has(`${LAYOUT_PREFIX}twin.wide.left`)).toBe(true);
    expect(readStored('twin.wide.left')).toEqual({ size: 300, collapsed: false });
    expect(readStored('nothing')).toBeNull();
    mem.set(`${LAYOUT_PREFIX}bad`, '{not json');
    expect(readStored('bad')).toBeNull();
    vi.stubGlobal('window', {
      localStorage: {
        getItem: () => {
          throw new Error('SecurityError');
        },
        setItem: () => {
          throw new Error('QuotaExceededError');
        },
      },
    });
    expect(readStored('twin.wide.left')).toBeNull();
    expect(() => writeStored('twin.wide.left', { size: 1 })).not.toThrow();
    vi.stubGlobal('window', undefined);
    expect(readStored('x')).toBeNull();
    expect(() => writeStored('x', 1)).not.toThrow();
  });
});
