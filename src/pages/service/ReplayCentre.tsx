/** Service Center: the replay centre (scene bar, strips, stage, states, transport). */
import { useRef, useState } from 'react';
import { Link } from '@tanstack/react-router';
import { Archive, Inbox, TriangleAlert } from 'lucide-react';
import type { SceneRecord } from '@/story/contracts';
import type { TwinRuntime } from '@/three/twin/runtime';
import { Banner, Button, buttonClass, Chip, cx, EmptyState, Icon, Toolbar, Tooltip } from '@/ui/primitives';
import { useElementSize } from '@/ui/hooks/useElementSize';
import { CompactStrip, TelemetryStrip } from '@/pages/twin/hud/TelemetryStrip';
import { LampsRow } from '@/pages/twin/hud/LampStrip';
import { useTwinUi } from '@/pages/twin/store';
import { CategoryIcon } from '@/pages/twin/story/categoryIcons';
import { StageOverlay } from '@/pages/twin/story/StageOverlay';
import { Viewport, type TwinLayout } from '@/pages/twin/Viewport';
import { versionNote } from './replay';
import { ORIGIN_WORD, sceneCategory, windowText } from './sceneModel';
import { deleteStoredScene, CENTRE_MIN } from './useServiceUi';
import type { ReplayState } from './useReplay';
import { ReplayTransport } from './ReplayTransport';

function StatePane({ children }: { children: React.ReactNode }) {
  return <div className="grid h-full min-h-60 place-items-center p-6">{children}</div>;
}

function ErrorState({ rec, replay, onRetry, onDeleted }: { rec: SceneRecord; replay: ReplayState; onRetry: () => void; onDeleted: (id: string) => void }) {
  const [confirm, setConfirm] = useState(false);
  const cancel = useRef<HTMLButtonElement>(null);
  const [say, setSay] = useState('');
  const reason = replay.reason;
  const body =
    reason === 'unknown-story'
      ? 'Its scenario is no longer part of this version of the app.'
      : reason === 'unknown-drive'
        ? 'Its legacy scenario is no longer available.'
        : reason === 'compile'
          ? 'The scenario could not be prepared for replay.'
          : 'The simulation could not start. Try again.';
  const stored = rec.origin !== 'seeded';
  let action: React.ReactNode = null;
  if (reason === 'load') {
    action = (
      <Button variant="secondary" size="sm" onClick={onRetry}>
        Try again
      </Button>
    );
  } else if (stored && !confirm) {
    action = (
      <Button
        variant="secondary"
        size="sm"
        onClick={() => {
          setConfirm(true);
          setTimeout(() => cancel.current?.focus(), 0);
        }}
      >
        Delete scene
      </Button>
    );
  } else if (stored) {
    action = (
      <div
        role="group"
        aria-label="Confirm deletion"
        className="flex flex-wrap items-center justify-center gap-2"
        onKeyDown={(e) => {
          if (e.key === 'Escape') {
            e.stopPropagation();
            setConfirm(false);
          }
        }}
      >
        <span className="text-body-sm text-text-hi">Delete this scene? This cannot be undone.</span>
        <Button
          variant="secondary"
          size="sm"
          onClick={() => {
            deleteStoredScene(rec.id);
            setSay('Scene deleted.');
            onDeleted(rec.id);
          }}
        >
          Delete
        </Button>
        <Button ref={cancel} variant="ghost" size="sm" onClick={() => setConfirm(false)}>
          Cancel
        </Button>
      </div>
    );
  }
  return (
    <StatePane>
      <EmptyState icon={<Icon icon={TriangleAlert} size={20} />} title="This scene can't be replayed" action={action}>
        {body}
      </EmptyState>
      <span className="sr-only" aria-live="polite">
        {say}
      </span>
    </StatePane>
  );
}

export function ReplayCentre({
  layout,
  rt,
  rec,
  missing,
  replay,
  onRetry,
  onShowNewest,
  onDeleted,
}: {
  layout: TwinLayout;
  rt: TwinRuntime;
  rec: SceneRecord | null;
  missing: boolean;
  replay: ReplayState;
  onRetry: () => void;
  onShowNewest: () => void;
  onDeleted: (id: string) => void;
}) {
  const root = useRef<HTMLElement>(null);
  const width = useElementSize(root, { width: 900, height: 600 }).width;
  const xray = useTwinUi((s) => s.xray);
  const interior = useTwinUi((s) => s.interior);
  const ready = replay.status === 'ready';
  const live = replay.sim !== null && (replay.status === 'loading' || ready);
  const sectionProps = {
    ref: root,
    'aria-label': 'Scene replay',
    'data-replay-status': replay.status,
    className: 'twin-center flex min-h-0 min-w-0 flex-1 flex-col',
  } as const;

  if (!rec) {
    return (
      <section {...sectionProps}>
        <StatePane>
          {missing ? (
            <EmptyState
              icon={<Icon icon={Inbox} size={20} />}
              title="Scene not found"
              action={
                <Button variant="secondary" size="sm" onClick={onShowNewest}>
                  Show newest scene
                </Button>
              }
            >
              It may have been deleted, or it was stored in another browser.
            </EmptyState>
          ) : (
            <EmptyState icon={<Icon icon={Inbox} size={20} />} title="No scene selected">
              Choose a scene from the list to replay it.
            </EmptyState>
          )}
        </StatePane>
      </section>
    );
  }

  const cat = sceneCategory(rec);
  const win = replay.window ?? rec.window;
  const legacy = rec.origin === 'seeded';
  const note = versionNote(rec);
  const compact = layout === 'narrow' || width < CENTRE_MIN;
  const ui = useTwinUi.getState();

  return (
    <section {...sectionProps}>
      <div className="flex min-h-11 shrink-0 flex-wrap items-center gap-x-3 gap-y-1.5 border-b border-line-subtle bg-base px-4 py-1.5">
        <span className="shrink-0 text-text-mid">{cat ? <CategoryIcon id={cat} /> : <Icon icon={Archive} />}</span>
        <h2 className="min-w-0 flex-1 text-title-sm text-text-hi">{rec.label}</h2>
        <Chip>{ORIGIN_WORD[rec.origin]}</Chip>
        <span className="num text-data-sm text-text-dim" data-service-window={`${win.fromS}-${win.toS}`}>
          {windowText(win, legacy)}
        </span>
        <Toolbar label="View">
          <Tooltip content="See-through body (X)">
            <Button variant="ghost" size="sm" pressed={xray} disabled={!ready} onClick={() => ui.set({ xray: !useTwinUi.getState().xray })}>
              X-ray
            </Button>
          </Tooltip>
          <Tooltip content="Driver's seat view with the dial (I)">
            <Button variant="ghost" size="sm" pressed={interior} disabled={!ready} onClick={() => ui.set({ interior: !useTwinUi.getState().interior })}>
              Cabin
            </Button>
          </Tooltip>
        </Toolbar>
        {rec.kind === 'story' && (
          <Tooltip content="Open this scenario in the twin from the start, without the injected faults.">
            <Link to="/twin" search={{ sc: rec.scenario, seed: rec.seed }} className={buttonClass('ghost', 'sm')}>
              Open in twin
            </Link>
          </Tooltip>
        )}
      </div>
      {note && (
        <div className="shrink-0 px-4 pt-3">
          <Banner tone="warning">
            {note.stored === null
              ? `Stored without a scenario version. The current version is ${note.current}, so the replay can differ from what the driver saw.`
              : `Stored with version ${note.stored} of this scenario. The current version is ${note.current}, so the replay can differ from what the driver saw.`}
          </Banner>
        </div>
      )}
      {replay.sim && (
        <>
          {compact ? (
            <CompactStrip />
          ) : (
            <>
              <TelemetryStrip />
              <LampsRow />
            </>
          )}
        </>
      )}
      <div data-region="stage-box" className={cx('relative min-h-0 flex-1', layout === 'narrow' && 'min-h-60')}>
        {live ? (
          <>
            <Viewport rt={rt} loading={replay.status === 'loading'} layout={layout} live={null} />
            <StageOverlay rt={rt} />
          </>
        ) : replay.status === 'error' ? (
          <ErrorState rec={rec} replay={replay} onRetry={onRetry} onDeleted={onDeleted} />
        ) : null}
      </div>
      {live && (
        <div className="shrink-0 border-t border-line-subtle bg-base">
          <ReplayTransport win={win} disabled={!ready} />
        </div>
      )}
      <span className="sr-only" aria-live="polite">
        {ready ? `Replay ready: ${rec.label}. Paused at the critical moment. ${windowText(win, legacy)}.` : ''}
      </span>
    </section>
  );
}
