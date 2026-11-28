import { useEffect } from 'react';
import type { SimController } from '@/core/contracts';
import { cyclePin } from './hud/ViewControls';
import { RATES, seekEvent } from './panels/Transport';
import { useTwinUi } from './store';

/** Form fields own every key: no shortcut fires while one has focus (text, number, range, checkbox, select…). */
export function isFormField(el: Element | null): boolean {
  if (!el) return false;
  const tag = el.tagName;
  return tag === 'INPUT' || tag === 'SELECT' || tag === 'TEXTAREA' || (el as HTMLElement).isContentEditable === true;
}

/**
 * Space play/pause · [ ] rate · ← → ±1 s (Shift ±10 s) · P/N prev/next event · I cabin · K lock director ·
 * C cycle shots · X x-ray · Esc exit cabin / close drawer / clear selection.
 * Single-key shortcuts can be switched off (store `shortcuts`, URL keys=0; WCAG 2.1.4) and are ignored
 * while focus is in a form field; native controls keep their own keys (Space on buttons, arrows in radio
 * groups and the grid). Escape is not a character key and always works outside form fields' own handling.
 */
export function useKeyboard(sim: SimController | null) {
  useEffect(() => {
    if (!sim) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.metaKey || e.ctrlKey || e.altKey) return;
      const el = e.target instanceof Element ? e.target : null;
      const ui = useTwinUi.getState();
      if (e.key === 'Escape') {
        if (el?.tagName === 'SELECT') return; // a native select uses Escape itself
        if (ui.interior) ui.set({ interior: false });
        else if (ui.drawerOpen) ui.set({ drawerOpen: false });
        else if (ui.selected) ui.select(null);
        else if (ui.lampFilter) ui.set({ lampFilter: null });
        else return;
        e.preventDefault();
        return;
      }
      if (!ui.shortcuts || isFormField(el)) return;
      const tag = el?.tagName ?? '';
      const role = el?.getAttribute('role') ?? null;
      // radios, grid rows, tabs, sliders and panel / sheet resize handles (separators) keep their arrow keys
      const ownsArrows = role === 'radio' || role === 'row' || role === 'tab' || role === 'slider' || role === 'separator' || !!el?.closest('[role="grid"], [role="treegrid"]');
      const ownsSpace = tag === 'BUTTON' || tag === 'A' || tag === 'SUMMARY' || role === 'radio' || role === 'row';
      const rateIdx = RATES.indexOf(sim.rate as (typeof RATES)[number]);
      switch (e.key) {
        case ' ':
          if (ownsSpace) return;
          if (sim.playing) sim.pause();
          else sim.play();
          break;
        case '[':
          sim.setRate(RATES[Math.max(0, (rateIdx < 0 ? 2 : rateIdx) - 1)]!);
          break;
        case ']':
          sim.setRate(RATES[Math.min(RATES.length - 1, (rateIdx < 0 ? 2 : rateIdx) + 1)]!);
          break;
        case 'ArrowLeft':
        case 'ArrowRight':
          if (ownsArrows) return;
          sim.seek(Math.max(0, Math.min(sim.duration, sim.time + (e.key === 'ArrowLeft' ? -1 : 1) * (e.shiftKey ? 10 : 1))));
          break;
        case 'p':
        case 'P':
          seekEvent(sim, -1);
          break;
        case 'n':
        case 'N':
          seekEvent(sim, 1);
          break;
        case 'i':
        case 'I':
          ui.set({ interior: !ui.interior });
          break;
        case 'k':
        case 'K':
          ui.set({ locked: !ui.locked });
          break;
        case 'c':
        case 'C':
          ui.set({ camPin: cyclePin(ui.camPin) });
          break;
        case 'x':
        case 'X':
          ui.set({ xray: !ui.xray });
          break;
        default:
          return;
      }
      e.preventDefault();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [sim]);
}
