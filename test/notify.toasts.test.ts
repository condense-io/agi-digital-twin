import { describe, expect, it } from 'vitest';
import type { StoryEvent } from '@/story/contracts';
import { announceText, dismissToast, EMPTY_TRAY, stepTray, toastFrom, TOAST_LIFE_MS, type TrayInput, type TrayState } from '@/pages/twin/story/log/toasts';

type N = NonNullable<StoryEvent['notify']>;
const note = (channel: N['channel'], title: string): N => ({ channel, audience: channel === 'app' ? 'owner' : channel === 'cluster' ? 'driver' : 'technician', title, body: `${title} body` });
const ev = (seq: number, t: number, p: Partial<StoryEvent> = {}): StoryEvent => ({ id: `s#${seq}`, seq, t, category: 'notification', severity: 'warning', source: 'edge', kind: 'notification', title: `E ${seq}`, ...p });
const events: StoryEvent[] = [
  ev(0, 10, { notify: note('cluster', 'Cluster') }),
  ev(1, 11),
  ev(2, 12, { notify: note('app', 'App') }),
  ev(3, 14, { notify: note('service-portal', 'Portal') }),
  ev(4, 30, { key: 'proactive-x', notify: note('app', 'Proactive') }),
];
const input = (p: Partial<TrayInput>): TrayInput => ({ storyKey: 's:1', t: 0, wallMs: 0, playing: true, rate: 1, hold: false, events, max: 2, ...p });
const start = (t: number, playing = true): TrayState => stepTray(EMPTY_TRAY, input({ t, playing })).state;

describe('notification tray reducer', () => {
  it('a new story key resets the tray without toasting past events', () => {
    const r = stepTray(EMPTY_TRAY, input({ t: 13 }));
    expect(r.added).toEqual([]);
    expect(r.state.toasts).toEqual([]);
    expect(r.state.storyKey).toBe('s:1');
    const again = stepTray(r.state, input({ storyKey: 's:2', t: 1, wallMs: 100 }));
    expect(again.state.lastT).toBe(1);
  });

  it('a playback crossing shows one toast once', () => {
    const s0 = start(9.9);
    const r = stepTray(s0, input({ t: 10.1, wallMs: 200 }));
    expect(r.added.map((x) => x.id)).toEqual(['s#0']);
    expect(r.state.toasts).toHaveLength(1);
    const r2 = stepTray(r.state, input({ t: 10.3, wallMs: 400 }));
    expect(r2.added).toEqual([]);
    expect(r2.state.toasts).toHaveLength(1);
  });

  it('several crossings in one step keep the newest within max', () => {
    const s0 = start(9.5);
    const r = stepTray(s0, input({ t: 14.5, wallMs: 400, rate: 16 }));
    expect(r.state.toasts.map((x) => x.id)).toEqual(['s#2', 's#3']);
    expect(r.added).toHaveLength(2);
  });

  it('max 1 keeps only the newest', () => {
    const s0 = start(9.5);
    const r = stepTray(s0, input({ t: 14.5, wallMs: 400, rate: 16, max: 1 }));
    expect(r.state.toasts.map((x) => x.id)).toEqual(['s#3']);
  });

  it('seeking backwards clears the tray and replays nothing', () => {
    const s0 = stepTray(start(9.9), input({ t: 10.1, wallMs: 200 })).state;
    const back = stepTray(s0, input({ t: 5, wallMs: 300 }));
    expect(back.state.toasts).toEqual([]);
    expect(back.added).toEqual([]);
    const next = stepTray(back.state, input({ t: 5.2, wallMs: 500 }));
    expect(next.state.toasts).toEqual([]);
  });

  it('a forward seek clears the tray and skips the jumped events', () => {
    const r = stepTray(start(9), input({ t: 20, wallMs: 100 }));
    expect(r.state.toasts).toEqual([]);
    expect(r.added).toEqual([]);
  });

  it('a time change while paused is a seek', () => {
    const s0 = start(9.9, false);
    const r = stepTray(s0, input({ t: 10.2, wallMs: 100, playing: false }));
    expect(r.added).toEqual([]);
    expect(r.state.toasts).toEqual([]);
  });

  it('stopping at a gate still counts as a crossing', () => {
    const r = stepTray(start(9.95, true), input({ t: 10, wallMs: 100, playing: false }));
    expect(r.added.map((x) => x.id)).toEqual(['s#0']);
  });

  it('toasts expire after 8 s of playing wall time, not while paused or held', () => {
    let s = stepTray(start(9.9), input({ t: 10.1, wallMs: 100 })).state;
    expect(s.toasts).toHaveLength(1);
    let wall = 100;
    let t = 10.1;
    const tick = (over: Partial<TrayInput>) => {
      wall += 1000;
      if (over.playing !== false) t += 0.001;
      s = stepTray(s, input({ t, wallMs: wall, ...over })).state;
    };
    for (let i = 0; i < 6; i++) tick({ hold: true });
    expect(s.toasts).toHaveLength(1);
    for (let i = 0; i < 2; i++) tick({ playing: false });
    expect(s.toasts).toHaveLength(1);
    for (let i = 0; i < TOAST_LIFE_MS / 1000 - 1; i++) tick({});
    expect(s.toasts).toHaveLength(1);
    tick({});
    expect(s.toasts).toHaveLength(1);
    tick({});
    expect(s.toasts).toHaveLength(0);
  });

  it('dismissToast removes one toast', () => {
    const s = stepTray(start(9.5), input({ t: 14.5, wallMs: 400, rate: 16 })).state;
    const d = dismissToast(s, 's#2');
    expect(d.toasts.map((x) => x.id)).toEqual(['s#3']);
    expect(d.ages['s#2']).toBeUndefined();
    expect(dismissToast(d, 'nope')).toBe(d);
  });

  it('stepTray returns the same toasts array when nothing was added or removed', () => {
    const s = stepTray(start(9.9), input({ t: 10.1, wallMs: 100 })).state;
    const r = stepTray(s, input({ t: 10.2, wallMs: 200 }));
    expect(r.state.toasts).toBe(s.toasts);
    const empty = start(1);
    expect(stepTray(empty, input({ t: 1.1, wallMs: 100 })).state.toasts).toBe(empty.toasts);
  });

  it('toastFrom carries channel, audience, title, body, severity and proactive', () => {
    expect(toastFrom(ev(9, 1))).toBeNull();
    const t = toastFrom(events[4] as StoryEvent);
    expect(t).toMatchObject({ channel: 'app', audience: 'owner', title: 'Proactive', body: 'Proactive body', severity: 'warning', proactive: true });
    expect(toastFrom(events[2] as StoryEvent)?.proactive).toBe(false);
  });

  it('announceText for one and for several toasts', () => {
    const a = toastFrom(events[2] as StoryEvent)!;
    const b = toastFrom(events[4] as StoryEvent)!;
    expect(announceText([])).toBe('');
    expect(announceText([a])).toBe('Owner app notification for the owner: App. App body');
    expect(announceText([b])).toBe('Proactive alert. Owner app notification for the owner: Proactive. Proactive body');
    expect(announceText([a, b])).toBe(`2 notifications. ${announceText([a])} ${announceText([b])}`);
  });
});
