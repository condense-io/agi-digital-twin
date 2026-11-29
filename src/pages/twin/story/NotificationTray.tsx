/**
 * Transient notification surfaces on the twin stage (events with `notify`: cluster alerts, owner-app pushes,
 * service-portal and quality-team notices) as toasts in the stage's bottom-right corner.
 * Mounted by TwinPage inside the stage region (position: absolute parent).
 */
import { useCallback, useRef } from 'react';
import { revealSection } from '@/ui/panels';
import { useElementSize } from '@/ui/hooks/useElementSize';
import { reducedMotion, useTwinUi } from '../store';
import { useStory } from './hooks';
import { ToastCard } from './log/Toast';
import { useIsNarrow } from './log/useIsNarrow';
import { useTray } from './log/useTray';
import './log/notify.css';
import { useStoryUi } from './storyUi';
import { STORY_SECTIONS } from './types';

const INITIAL_STAGE = { width: 800, height: 400 } as const;
const SHORT_STAGE = 340;

export function NotificationTray() {
  const story = useStory();
  if (!story) return null;
  return <Tray />;
}

function Tray() {
  const layerRef = useRef<HTMLDivElement>(null);
  const trayRef = useRef<HTMLElement>(null);
  const hold = useRef(false);
  const narrow = useIsNarrow();
  const { height } = useElementSize(layerRef, INITIAL_STAGE);
  const max = narrow || height < SHORT_STAGE ? 1 : 2;
  const reduced = useTwinUi((s) => reducedMotion(s));
  const { toasts, dismiss, announcement } = useTray({ max, hold });

  const onDismiss = useCallback(
    (id: string, viaKeyboard: boolean) => {
      dismiss(id);
      if (!viaKeyboard) return;
      requestAnimationFrame(() => trayRef.current?.querySelector<HTMLButtonElement>('button[aria-label^="Dismiss notification"]')?.focus());
    },
    [dismiss],
  );
  const onShowInLog = useCallback((eventId: string) => {
    useStoryUi.getState().set({ eventFocus: eventId });
    revealSection(STORY_SECTIONS.events);
  }, []);

  return (
    <div ref={layerRef} className="pointer-events-none absolute inset-0 z-(--z-hud)">
      <p className="sr-only" role="status" aria-live="polite" aria-atomic="true">
        {announcement}
      </p>
      {toasts.length > 0 && (
        <section
          ref={trayRef}
          aria-label="Notifications"
          className="q-notify-tray"
          data-narrow={narrow || undefined}
          data-reduced={reduced || undefined}
          onPointerEnter={() => {
            hold.current = true;
          }}
          onPointerLeave={() => {
            hold.current = false;
          }}
          onFocus={() => {
            hold.current = true;
          }}
          onBlur={(e) => {
            if (!e.currentTarget.contains(e.relatedTarget as Node | null)) hold.current = false;
          }}
        >
          {toasts.map((t) => (
            <ToastCard key={t.id} toast={t} showInLog={!narrow} onDismiss={onDismiss} onShowInLog={onShowInLog} />
          ))}
        </section>
      )}
    </div>
  );
}
