/** Pure reducer of the notification tray: which toasts to show, once per playback crossing. */
import type { EventSeverity, StoryEvent } from '@/story/contracts';
import { isProactive } from './model';
import { AUDIENCE_WORD, CHANNEL_WORD, type NotifyAudience, type NotifyChannel } from './words';

export const TOAST_LIFE_MS = 8000;
export const SEEK_TOLERANCE_S = 0.75;
export const MAX_WALL_STEP_MS = 1000;
export interface Toast {
  readonly id: string; readonly eventId: string; readonly t: number;
  readonly channel: NotifyChannel; readonly audience: NotifyAudience;
  readonly title: string; readonly body: string; readonly severity: EventSeverity; readonly proactive: boolean;
}
export interface TrayState {
  readonly storyKey: string | null; readonly lastT: number; readonly lastWallMs: number; readonly wasPlaying: boolean;
  readonly toasts: readonly Toast[]; readonly ages: Readonly<Record<string, number>>;
}
export interface TrayInput {
  storyKey: string; t: number; wallMs: number; playing: boolean; rate: number; hold: boolean;
  events: readonly StoryEvent[]; max: number;
}
const NO_TOASTS: readonly Toast[] = [];
export const EMPTY_TRAY: TrayState = { storyKey: null, lastT: 0, lastWallMs: 0, wasPlaying: false, toasts: NO_TOASTS, ages: {} };

export function toastFrom(e: StoryEvent): Toast | null {
  if (!e.notify) return null;
  return {
    id: e.id,
    eventId: e.id,
    t: e.t,
    channel: e.notify.channel,
    audience: e.notify.audience,
    title: e.notify.title,
    body: e.notify.body,
    severity: e.severity,
    proactive: isProactive(e),
  };
}

export function stepTray(state: TrayState, input: TrayInput): { state: TrayState; added: readonly Toast[] } {
  const { storyKey, t, wallMs, playing, rate } = input;
  if (storyKey !== state.storyKey) {
    return { state: { storyKey, lastT: t, lastWallMs: wallMs, wasPlaying: playing, toasts: NO_TOASTS, ages: {} }, added: [] };
  }
  const dtWall = Math.min(MAX_WALL_STEP_MS, Math.max(0, wallMs - state.lastWallMs));
  const moving = state.wasPlaying || playing;
  const expected = moving ? (dtWall / 1000) * rate : 0;
  const seek = t < state.lastT - 1e-6 || (!moving && t > state.lastT + 1e-6) || t - state.lastT > expected + SEEK_TOLERANCE_S;
  if (seek) {
    return {
      state: {
        storyKey,
        lastT: t,
        lastWallMs: wallMs,
        wasPlaying: playing,
        toasts: state.toasts.length === 0 ? state.toasts : NO_TOASTS,
        ages: {},
      },
      added: [],
    };
  }
  let toasts = state.toasts;
  const ages: Record<string, number> = { ...state.ages };
  const created: Toast[] = [];
  for (const e of input.events) {
    if (!e.notify) continue;
    if (e.t > state.lastT && e.t <= t + 1e-6) {
      const toast = toastFrom(e);
      if (toast) {
        created.push(toast);
        ages[toast.id] = 0;
      }
    }
  }
  let changed = false;
  if (created.length > 0) {
    toasts = [...toasts, ...created];
    changed = true;
  }
  if (playing && state.wasPlaying && !input.hold) {
    for (const toast of toasts) ages[toast.id] = (ages[toast.id] ?? 0) + dtWall;
    if (toasts.some((x) => (ages[x.id] ?? 0) >= TOAST_LIFE_MS)) {
      toasts = toasts.filter((x) => (ages[x.id] ?? 0) < TOAST_LIFE_MS);
      changed = true;
    }
  }
  if (toasts.length > input.max) {
    toasts = toasts.slice(toasts.length - input.max);
    changed = true;
  }
  const alive = new Set(toasts.map((x) => x.id));
  for (const id of Object.keys(ages)) if (!alive.has(id)) delete ages[id];
  const added = created.filter((x) => alive.has(x.id));
  return { state: { storyKey, lastT: t, lastWallMs: wallMs, wasPlaying: playing, toasts: changed ? toasts : state.toasts, ages }, added };
}

export function dismissToast(state: TrayState, id: string): TrayState {
  if (!state.toasts.some((x) => x.id === id)) return state;
  const ages = { ...state.ages };
  delete ages[id];
  return { ...state, toasts: state.toasts.filter((x) => x.id !== id), ages };
}

const single = (x: Toast): string =>
  `${x.proactive ? 'Proactive alert. ' : ''}${CHANNEL_WORD[x.channel]} notification for the ${AUDIENCE_WORD[x.audience].toLowerCase()}: ${x.title}. ${x.body}`;

export function announceText(added: readonly Toast[]): string {
  if (added.length === 0) return '';
  if (added.length === 1) return single(added[0] as Toast);
  return `${added.length} notifications. ${added.map(single).join(' ')}`;
}
