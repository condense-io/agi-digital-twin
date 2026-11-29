/**
 * /service: the Service Center. Scene replay of stored SceneRecords (customer "last 30 min", edge auto-captures,
 * legacy scenes) and remote diagnostics; the DTC library is its second option (/dtc).
 * Everything the Service Center needs lives under src/pages/service/**.
 */
import '@/pages/twin/twin.css';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate, useSearch } from '@tanstack/react-router';
import type { SceneRecord } from '@/story/contracts';
import { TwinRuntime } from '@/three/twin/runtime';
import { BottomSheet, fitPanels, ResizablePanel, Tabs, useSheet, usePanel } from '@/ui/panels';
import { useElementSize } from '@/ui/hooks/useElementSize';
import { PageHeader } from '../shared/PageHeader';
import { ServiceModeSwitch } from '../shared/ServiceModeSwitch';
import { SeriesStore } from '../twin/series';
import { SimContext } from '../twin/simHooks';
import type { TwinLayout } from '../twin/Viewport';
import { DiagnosticsBody, diagnosticsRail, EventsSection } from './DiagnosticsPanel';
import { ReplayCentre } from './ReplayCentre';
import { replayEventTimes } from './ReplayTransport';
import { ScenesList, scenesRail } from './ScenesPanel';
import { resolveSelection } from './sceneModel';
import { useReplay, type ReplayState } from './useReplay';
import { CENTRE_MIN, panelBounds, SHEET_PEEK, useReplayKeys, useSceneList, useServiceLayout, useServiceTwinUi, useTouched } from './useServiceUi';

interface Shared {
  rt: TwinRuntime;
  list: readonly SceneRecord[];
  rec: SceneRecord | null;
  missing: boolean;
  replay: ReplayState;
  select: (id: string | null) => void;
  onRetry: () => void;
}

export default function ServicePage() {
  const layout = useServiceLayout();
  const series = useMemo(() => new SeriesStore(), []);
  const rt = useMemo(() => new TwinRuntime(series), [series]);
  useServiceTwinUi(rt);
  const list = useSceneList();
  const { scene: param } = useSearch({ from: '/service' });
  const navigate = useNavigate();
  const sel = resolveSelection(list, param);
  const rec = sel.id ? (list.find((r) => r.id === sel.id) ?? null) : null;
  const [attempt, setAttempt] = useState(0);
  const replay = useReplay(rec, rt, series, attempt);
  const select = useCallback((id: string | null) => void navigate({ to: '/service', search: id ? { scene: id } : {}, replace: true }), [navigate]);
  // auto-select writes ?scene=
  useEffect(() => {
    if (param === undefined && sel.id) select(sel.id);
  }, [param, sel.id, select]);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const eventTimes = useMemo(() => replayEventTimes(replay.sim), [replay.sim, replay.status]);
  useReplayKeys(replay.status === 'ready' ? replay.sim : null, replay.window, eventTimes);
  const onRetry = useCallback(() => setAttempt((n) => n + 1), []);
  const shared: Shared = { rt, list, rec, missing: sel.missing, replay, select, onRetry };
  return (
    <div className="fixed inset-x-0 bottom-0 top-14 flex flex-col bg-void text-text-hi">
      <PageHeader title="Service Center" description="Replay stored failure scenes and diagnose remotely before the vehicle arrives. All data is synthetic." right={<ServiceModeSwitch />} />
      <SimContext.Provider value={replay.sim}>{layout === 'narrow' ? <NarrowService {...shared} /> : <DockedService layout={layout} {...shared} />}</SimContext.Provider>
    </div>
  );
}

function centre(s: Shared, layout: TwinLayout) {
  return (
    <ReplayCentre
      layout={layout}
      rt={s.rt}
      rec={s.rec}
      missing={s.missing}
      replay={s.replay}
      onRetry={s.onRetry}
      onShowNewest={() => s.select(null)}
      onDeleted={(id) => {
        if (id === s.rec?.id) s.select(null);
      }}
    />
  );
}

function DockedService({ layout, ...s }: Shared & { layout: 'wide' | 'mid' }) {
  const big = useMemo(() => window.innerWidth >= 1440, []);
  const b = useMemo(() => panelBounds(layout, big), [layout, big]);
  const scenesRaw = usePanel(`service.${layout}.scenes`, b.scenes, { collapsed: layout === 'mid' });
  const diagRaw = usePanel(`service.${layout}.diagnostics`, b.diagnostics);
  const [touched, setTouched] = useState<'scenes' | 'diagnostics'>('diagnostics');
  const scenes = useTouched(scenesRaw, () => setTouched('scenes'));
  const diag = useTouched(diagRaw, () => setTouched('diagnostics'));
  const work = useRef<HTMLDivElement>(null);
  const width = useElementSize(work, { width: window.innerWidth, height: window.innerHeight }).width;
  const fit = fitPanels(width, CENTRE_MIN, [
    { state: scenes.state, bounds: scenes.bounds, priority: touched === 'scenes' ? 2 : 1 },
    { state: diag.state, bounds: diag.bounds, priority: touched === 'diagnostics' ? 2 : 1 },
  ]);
  const storedCount = s.list.filter((r) => r.origin !== 'seeded').length;
  const onDeleted = (id: string) => {
    if (id === s.rec?.id) s.select(null);
  };
  return (
    <div ref={work} className="relative isolate flex min-h-0 flex-1">
      <ResizablePanel id="service-scenes" title="Scenes" edge="left" api={scenes} extent={fit.widths[0]!} forcedCollapsed={fit.forcedCollapsed[0]} rail={scenesRail(storedCount)}>
        <ScenesList list={s.list} selectedId={s.rec?.id ?? null} onSelect={(id) => s.select(id)} onDeleted={onDeleted} />
      </ResizablePanel>
      {centre(s, layout)}
      <ResizablePanel id="service-diagnostics" title="Diagnostics" edge="right" api={diag} extent={fit.widths[1]!} forcedCollapsed={fit.forcedCollapsed[1]} rail={diagnosticsRail(s.rec?.kind ?? null)}>
        <DiagnosticsBody rec={s.rec} win={s.replay.window} showEvents />
      </ResizablePanel>
    </div>
  );
}

type SheetTab = 'scenes' | 'diagnostics' | 'events';
const TABS = [
  { key: 'scenes' as const, label: 'Scenes' },
  { key: 'diagnostics' as const, label: 'Diagnostics' },
  { key: 'events' as const, label: 'Events' },
];

function NarrowService(s: Shared) {
  const sheet = useSheet('service.sheet');
  const [tab, setTab] = useState<SheetTab>('scenes');
  const onDeleted = (id: string) => {
    if (id === s.rec?.id) s.select(null);
  };
  return (
    <>
      <div className="flex min-h-0 flex-1 flex-col" style={{ paddingBottom: SHEET_PEEK + 18 }}>
        {centre(s, 'narrow')}
      </div>
      <BottomSheet
        id="service-sheet"
        title="Panels"
        api={sheet}
        peek={SHEET_PEEK}
        header={
          <Tabs
            label="Panels"
            idBase="service-sheet"
            tabs={TABS}
            value={tab}
            onChange={(k) => {
              setTab(k);
              sheet.open();
            }}
          />
        }
      >
        <div role="tabpanel" id={`service-sheet-panel-${tab}`} aria-labelledby={`service-sheet-tab-${tab}`} className="pb-8">
          {tab === 'scenes' && (
            <ScenesList
              list={s.list}
              selectedId={s.rec?.id ?? null}
              onSelect={(id) => {
                s.select(id);
                sheet.setIndex(0);
              }}
              onDeleted={onDeleted}
            />
          )}
          {tab === 'diagnostics' && <DiagnosticsBody rec={s.rec} win={s.replay.window} showEvents={false} />}
          {tab === 'events' && <EventsSection rec={s.rec} win={s.replay.window} />}
        </div>
      </BottomSheet>
    </>
  );
}
