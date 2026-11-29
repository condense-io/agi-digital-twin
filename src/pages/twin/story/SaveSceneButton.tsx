/**
 * The customer's "store the last 30 min" button (simulated as SCENE_WINDOW_S) in the transport, and the edge
 * auto-capture for story events that carry `capture`. Both write SceneRecords the Service Center replays.
 * Frozen export names and signatures: `SaveSceneButton()` and
 * `useEdgeCapture(): void` (TwinPage, Transport and StageViewControl mount them).
 */
import { useCallback, useEffect, useRef, useState, type KeyboardEvent } from 'react';
import { Link } from '@tanstack/react-router';
import { Bookmark, CircleCheck, X } from 'lucide-react';
import type { SceneRecord } from '@/story/contracts';
import { Popover } from '@/ui/panels';
import { Button, buttonClass, Icon, IconButton, Tooltip } from '@/ui/primitives';
import { focusables } from '@/ui/primitives/useDismiss';
import { asStory } from '@/story/storySim';
import { createSceneStore, MIN_SCENE_S, SCENE_REAL_WINDOW_MIN, SCENE_WINDOW_S, sceneStore } from '@/story/scenes';
import { customerSceneInput, EdgeCaptureWatcher, MAX_SCENE_FAULTS, renameScene, saveScene } from '@/pages/service/sceneCapture';
import { clampLabel, LABEL_MAX, windowText } from '@/pages/service/sceneModel';
import { useSim, useSimSelector } from '../simHooks';

const NB = ' ';
const WINDOW_MIN = Math.round(SCENE_WINDOW_S / 60);
const TIP_READY = `Stores the last ${SCENE_REAL_WINDOW_MIN}${NB}min (simulated as ${WINDOW_MIN}${NB}min) so a service centre can replay the scene.`;
const TIP_WAIT = `Available once ${MIN_SCENE_S}${NB}s of the scenario have played.`;
const CLOSE_AFTER_MS = 8000;
const SAY_CLEAR_MS = 6000;

interface Notice {
  kind: 'customer' | 'edge';
  record: SceneRecord;
  persisted: boolean;
  evicted: boolean;
  truncated: boolean;
}

export function SaveSceneButton() {
  const sim = useSim();
  const ready = useSimSelector((s) => s.time >= MIN_SCENE_S && !!asStory(s)?.story, 2);
  const btn = useRef<HTMLButtonElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const [notice, setNotice] = useState<Notice | null>(null);
  const [say, setSay] = useState('');
  const sayTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  const announce = useCallback((msg: string) => {
    setSay(msg);
    clearTimeout(sayTimer.current);
    sayTimer.current = setTimeout(() => setSay(''), SAY_CLEAR_MS);
  }, []);
  useEffect(() => () => clearTimeout(sayTimer.current), []);

  const save = () => {
    const st = asStory(sim)?.story;
    if (!st || !ready) return;
    const out = saveScene(sceneStore(), customerSceneInput({ story: st, faults: sim.faults, time: sim.time }));
    if (!out.record) {
      announce('The scene could not be saved.');
      return;
    }
    setNotice({ kind: 'customer', record: out.record, persisted: out.persisted, evicted: out.evicted, truncated: sim.faults.length > MAX_SCENE_FAULTS });
    announce(out.persisted ? `Scene saved: ${out.record.label}.` : `Scene saved for this session only: ${out.record.label}.`);
  };

  // edge captures stored while this story plays
  useEffect(() => {
    const store = sceneStore();
    let known = new Set(store.list().filter((r) => r.origin === 'edge').map((r) => r.id));
    return store.subscribe(() => {
      const st = asStory(sim)?.story;
      const edge = store.list().filter((r) => r.origin === 'edge');
      const fresh = edge.find((r) => !known.has(r.id) && !!st && r.scenario === st.def.id && r.seed === st.timeline.seed);
      known = new Set(edge.map((r) => r.id));
      if (!fresh) return;
      let persisted = false;
      try {
        persisted = createSceneStore().get(fresh.id) !== null;
      } catch {
        persisted = false;
      }
      setNotice({ kind: 'edge', record: fresh, persisted, evicted: false, truncated: false });
      announce(`Edge stored a scene: ${fresh.label}.`);
    });
  }, [sim, announce]);

  const onButtonKey = (e: KeyboardEvent<HTMLButtonElement>) => {
    if (notice && e.key === 'Tab' && !e.shiftKey && panel.current) {
      const first = focusables(panel.current)[0];
      if (first) {
        e.preventDefault();
        first.focus();
      }
    }
  };

  return (
    <div className="relative flex shrink-0 items-center">
      <Tooltip content={ready ? TIP_READY : TIP_WAIT}>
        <Button ref={btn} variant="secondary" size="sm" disabled={!ready} onClick={save} onKeyDown={onButtonKey}>
          <Icon icon={Bookmark} />
          {`Save last ${SCENE_REAL_WINDOW_MIN}${NB}min`}
        </Button>
      </Tooltip>
      <SavedNotice notice={notice} setNotice={setNotice} btn={btn} panel={panel} announce={announce} />
      <span className="sr-only" aria-live="polite">
        {say}
      </span>
    </div>
  );
}

function SavedNotice({
  notice,
  setNotice,
  btn,
  panel,
  announce,
}: {
  notice: Notice | null;
  setNotice: (n: Notice | null) => void;
  btn: React.RefObject<HTMLButtonElement | null>;
  panel: React.RefObject<HTMLDivElement | null>;
  announce: (m: string) => void;
}) {
  const [hover, setHover] = useState(false);
  const [focusWithin, setFocusWithin] = useState(false);
  const [renaming, setRenaming] = useState(false);
  const [draft, setDraft] = useState('');
  const [error, setError] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const noticeId = notice?.record.id ?? null;
  const open = notice !== null;

  // reset local state for every new notice
  useEffect(() => {
    setRenaming(false);
    setError(false);
    setHover(false);
    setFocusWithin(false);
  }, [noticeId, notice?.kind]);

  // auto-close 8 s after opening; paused while hovered, focused or renaming; restarts when all are false
  const paused = hover || focusWithin || renaming;
  useEffect(() => {
    if (!open || paused) return;
    const id = setTimeout(() => setNotice(null), CLOSE_AFTER_MS);
    return () => clearTimeout(id);
  }, [open, paused, noticeId, setNotice]);

  useEffect(() => {
    if (renaming) input.current?.focus();
  }, [renaming]);

  const close = () => setNotice(null);
  const focusBtn = () => btn.current?.focus();

  const onPanelKey = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.key !== 'Tab' || !panel.current) return;
    const list = focusables(panel.current);
    if (list.length === 0) return;
    const active = document.activeElement;
    if (e.shiftKey && active === list[0]) {
      e.preventDefault();
      focusBtn();
    } else if (!e.shiftKey && active === list[list.length - 1]) {
      e.preventDefault();
      setNotice(null);
      focusBtn();
    }
  };

  if (!notice) return null;
  const { record, kind } = notice;
  const title = kind === 'customer' ? 'Scene saved' : 'Edge stored a scene';

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!draft.trim()) {
      setError(true);
      input.current?.focus();
      return;
    }
    const next = renameScene(sceneStore(), record, clampLabel(draft, record.label));
    if (next) {
      setNotice({ ...notice, record: next });
      setRenaming(false);
      setError(false);
      announce('Label saved.');
      focusBtn();
    }
  };

  return (
    <Popover
      anchor={btn.current}
      open={open}
      onClose={close}
      role="dialog"
      aria-label={title}
      side="top"
      align="end"
      width={320}
      panelRef={panel}
      onPointerEnter={() => setHover(true)}
      onPointerLeave={() => setHover(false)}
      onKeyDown={onPanelKey}
    >
      <div
        className="p-4"
        onFocus={() => setFocusWithin(true)}
        onBlur={(e) => {
          if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setFocusWithin(false);
        }}
      >
        <div className="flex items-start gap-3">
          <span className="mt-0.5 shrink-0 text-state-normal">
            <Icon icon={CircleCheck} />
          </span>
          <div className="min-w-0 flex-1">
            <p className="text-title-sm text-text-hi">{title}</p>
            <p className="mt-1 text-body-sm text-text-hi">{record.label}</p>
            <p className="num mt-1 text-data-sm text-text-dim">{windowText(record.window)}</p>
            <p className="mt-1 text-caption text-text-mid">{notice.persisted ? 'Kept in this browser. The Service Center lists it now.' : 'Kept for this session only: browser storage is unavailable.'}</p>
            {notice.evicted && <p className="mt-1 text-caption text-text-mid">The oldest stored scene was removed (24 are kept).</p>}
            {notice.truncated && <p className="mt-1 text-caption text-text-mid">Only the first 32 injected faults were stored.</p>}
            {kind === 'edge' && <p className="mt-1 text-caption text-text-mid">Stored automatically when the edge detected a critical event.</p>}
          </div>
          <IconButton size="sm" label="Close" icon={<Icon icon={X} />} onClick={() => { close(); focusBtn(); }} />
        </div>
        {renaming ? (
          <form className="mt-3 flex flex-col gap-2" onSubmit={submit} noValidate>
            <label htmlFor="save-scene-label" className="text-caption text-text-mid">
              Scene label
            </label>
            <input
              id="save-scene-label"
              ref={input}
              className="twin-input"
              maxLength={LABEL_MAX}
              value={draft}
              aria-invalid={error || undefined}
              aria-describedby={error ? 'save-scene-label-error' : undefined}
              onChange={(e) => {
                setDraft(e.target.value);
                setError(false);
              }}
            />
            {error && (
              <p id="save-scene-label-error" className="text-caption text-state-alarm">
                Enter a label of 1 to 60 characters.
              </p>
            )}
            <div className="flex items-center justify-between gap-2">
              <span className="num text-data-xs text-text-dim">{`${draft.length}/${LABEL_MAX}`}</span>
              <span className="flex items-center gap-2">
                <Button type="button" variant="ghost" size="sm" onClick={() => setRenaming(false)}>
                  Cancel
                </Button>
                <Button type="submit" variant="primary" size="sm">
                  Save label
                </Button>
              </span>
            </div>
          </form>
        ) : (
          <div className="mt-3 flex flex-wrap items-center gap-2">
            <Link to="/service" search={{ scene: record.id }} className={buttonClass('primary', 'sm')} onClick={close}>
              Open Service Center
            </Link>
            <Button
              variant="ghost"
              size="sm"
              onClick={() => {
                setDraft(record.label);
                setError(false);
                setRenaming(true);
              }}
            >
              Rename
            </Button>
          </div>
        )}
      </div>
    </Popover>
  );
}

/** Edge auto-capture: store a SceneRecord when forward playback crosses an event with `capture`. No state, no re-renders. */
export function useEdgeCapture(): void {
  const sim = useSim();
  useEffect(() => {
    const watcher = new EdgeCaptureWatcher(sceneStore());
    const check = () => {
      const st = asStory(sim);
      watcher.check(st ?? { time: sim.time, playing: sim.playing, faults: [], window: null, story: null });
    };
    check();
    return sim.subscribe(check);
  }, [sim]);
}
