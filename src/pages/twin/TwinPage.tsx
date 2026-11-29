import { useEffect, useMemo, useRef, useState } from 'react';
import { Cloud, Cpu, Link2 } from 'lucide-react';
import type { SimController } from '@/core/contracts';
import { createLiveSim, createSim, liveScenarioId } from '@/sim';
import { createStorySim } from '@/story/storySim';
import { TwinRuntime } from '@/three/twin/runtime';
import { BRAND } from '@/app/brand';
import { BottomSheet, fitPanels, ResizablePanel, Tabs, useSheet, usePanel, type PanelAction, type PanelApi, type PanelBounds, type RailItem } from '@/ui/panels';
import { Icon } from '@/ui/primitives/Icon';
import { useElementSize } from '@/ui/hooks/useElementSize';
import { CompactStrip, TelemetryStrip } from './hud/TelemetryStrip';
import { LampsRow } from './hud/LampStrip';
import { CompactViewbar, Viewbar } from './hud/ViewControls';
import { useLiveInfo, useLiveParam } from './live';
import { EventLogSection, Inspector, InspectorCore, RIGHT_SECTIONS, useRightBadges } from './panels/Inspector';
import { HealthMatrix, InjectPanel, LEFT_SECTIONS, LeftRail, useLeftBadges } from './panels/LeftRail';
import { Transport } from './panels/Transport';
import { SeriesStore } from './series';
import { SimContext } from './simHooks';
import { deviceDefaultModel, useTwinUi } from './store';
import { CategoryDetailSection } from './story/CategoryDetail';
import { EdgeCloudDock } from './story/EdgeCloudDock';
import { NotificationTray } from './story/NotificationTray';
import { StageOverlay } from './story/StageOverlay';
import { FleetStageSlot, StoryBridge } from './story/StageViewControl';
import { ScenarioPicker, Storyline } from './story/StoryPanel';
import { STORY_SECTIONS } from './story/types';
import { useKeyboard } from './useKeyboard';
import { clampToSim, readUrl, useUrlWriter } from './urlState';
import { Viewport, type TwinLayout } from './Viewport';
import './twin.css';

function useLayout(): TwinLayout {
  const get = (): TwinLayout => (window.matchMedia('(min-width: 1280px)').matches ? 'wide' : window.matchMedia('(min-width: 1024px)').matches ? 'mid' : 'narrow');
  const [l, setL] = useState<TwinLayout>(get);
  useEffect(() => {
    const qs = [window.matchMedia('(min-width: 1280px)'), window.matchMedia('(min-width: 1024px)')];
    const on = () => setL(get());
    qs.forEach((q) => q.addEventListener('change', on));
    return () => qs.forEach((q) => q.removeEventListener('change', on));
  }, []);
  return l;
}

function useSystemReducedMotion() {
  useEffect(() => {
    const q = window.matchMedia('(prefers-reduced-motion: reduce)');
    const on = () => useTwinUi.setState({ systemReduced: q.matches });
    on();
    q.addEventListener('change', on);
    return () => q.removeEventListener('change', on);
  }, []);
}

const RAIL = 44;
/** Side-panel bounds per layout class (spec §4.5: 280 / 340, and 320 / 400 from 1600 px). */
function boundsFor(layout: TwinLayout, big: boolean): { left: PanelBounds; right: PanelBounds } {
  if (layout === 'wide')
    return {
      left: { min: 240, max: 520, initial: big ? 320 : 280, rail: RAIL },
      right: { min: 300, max: 640, initial: big ? 400 : 340, rail: RAIL },
    };
  return { left: { min: 240, max: 420, initial: 280, rail: RAIL }, right: { min: 300, max: 520, initial: 340, rail: RAIL } };
}
/** The Edge–Cloud dock under the stage (00-ARCHITECTURE §3): resizable, collapsible to a 44 px rail, maximisable. */
const DOCK: PanelBounds = { min: 160, max: 420, initial: 216, rail: RAIL };
/**
 * The stage column never gets narrower than this (the telemetry strip's cell budget): panels shrink, then fold to
 * their rails (fitPanels). The panel the viewer touched last keeps its room; the other one gives way.
 */
const CENTRE_MIN = 640;
/** The stage keeps at least this height: the dock shrinks, then folds to its rail. */
const STAGE_MIN_H = 260;
/** Viewbar height under the stage (spec §4.5). */
const VIEWBAR_H = 48;
/** Sheet height at peek (grabber + tab row): the page reserves it at the bottom. */
const SHEET_PEEK = 56;

type SheetTab = 'story' | 'events' | 'edge' | 'inspect' | 'health' | 'faults';

/** /twin and /twin?live=<id>: one workspace per data source (a new live vehicle remounts it with a fresh controller). */
export default function TwinPage() {
  const liveId = useLiveParam();
  return <TwinWorkspace key={liveId ?? 'synthetic'} liveId={liveId} />;
}

function TwinWorkspace({ liveId }: { liveId: string | null }) {
  const series = useMemo(() => new SeriesStore(), []);
  const rt = useMemo(() => new TwinRuntime(series), [series]);
  useEffect(() => {
    if (!import.meta.env.DEV) return;
    (window as unknown as { __twin?: TwinRuntime }).__twin = rt; // dev-only handle for debugging / capture scripts
    return () => {
      delete (window as unknown as { __twin?: TwinRuntime }).__twin;
    };
  }, [rt]);
  const init = useMemo(readUrl, []);
  const layout = useLayout();
  const [sim, setSim] = useState<SimController | null>(null);
  const [loading, setLoading] = useState(true);
  useSystemReducedMotion();

  // one controller per mount (created in an effect so StrictMode's double mount never reuses a disposed one)
  useEffect(() => {
    // synthetic: the Edge–Cloud story engine over the vehicle simulation; live: the read-only fleet feed
    const s = liveId ? createLiveSim(liveId) : createStorySim(createSim());
    rt.sim = s;
    setSim(s);
    // paused = frameloop "demand": any sim notification (load, seek, inject, rate) or UI change
    // (selection, pin, lock, lens, x-ray, cabin) must redraw the scene
    const unsubSim = s.subscribe(() => rt.invalidate());
    const unsubUi = useTwinUi.subscribe(() => rt.invalidate());
    useTwinUi.setState({
      lens: init.lens ?? 'both',
      camPin: init.cam ?? 'auto',
      selected: init.sel ?? null,
      focusSeq: init.sel ? useTwinUi.getState().focusSeq + 1 : useTwinUi.getState().focusSeq,
      xray: !!init.xray,
      interior: !!init.cabin,
      reducedPref: init.rm === undefined ? 'system' : init.rm ? 'on' : 'off',
      tier: init.q ?? 'high',
      tierLocked: !!init.q,
      model: init.model ?? null,
      autoModel: deviceDefaultModel(),
      // session state: an explicit keys=0/1 in the URL wins, otherwise keep this session's choice
      shortcuts: init.keys ?? useTwinUi.getState().shortcuts,
      locked: false,
      hovered: null,
      lampFilter: null,
      lampFocus: null,
      healthHover: false,
      drawerOpen: false,
    });
    let alive = true;
    // URL values are validated in readUrl and clamped against this controller's scenarios (story ids) here
    const safe = clampToSim(init, s);
    const scenarioId = liveId ? liveScenarioId(liveId) : safe.sc;
    if (scenarioId)
      void s
        .load(scenarioId, init.seed)
        .then(() => {
          if (!alive) return;
          if (safe.r !== undefined) s.setRate(safe.r);
          if (safe.t !== undefined && !liveId) s.seek(Math.min(safe.t, s.duration));
          if (!init.paused) s.play();
          setLoading(false);
        })
        .catch(() => {
          // disposed before the compute finished (StrictMode remount / navigation), or the live feed failed:
          // the controller keeps its own status; the page stops showing "Preparing"
          if (alive) setLoading(false);
        });
    return () => {
      alive = false;
      unsubSim();
      unsubUi();
      rt.sim = null;
      s.dispose();
      series.clear();
    };
  }, [rt, init, series, liveId]);

  useKeyboard(sim);
  useUrlWriter(sim, !loading);

  const loadScenario = (id: string) => {
    if (!sim) return;
    setLoading(true);
    series.clear();
    useTwinUi.getState().select(null);
    void sim
      .load(id)
      .then(() => {
        sim.play();
        setLoading(false);
      })
      .catch(() => setLoading(false));
  };

  if (!sim) return <div className="fixed inset-x-0 bottom-0 top-14 bg-void" aria-busy="true" />;
  return (
    <SimContext.Provider value={sim}>
      <h1 className="sr-only">
        {BRAND.product}: {BRAND.vehicle} digital twin ({liveId ? `live data from ${liveId}` : 'edge and cloud scenarios, synthetic data'})
      </h1>
      <StoryBridge />
      {layout === 'narrow' ? (
        <NarrowWorkspace rt={rt} loading={loading} series={series} onLoad={loadScenario} />
      ) : (
        <DockedWorkspace rt={rt} loading={loading} series={series} layout={layout} onLoad={loadScenario} />
      )}
    </SimContext.Provider>
  );
}

/** The stage region's contents: the 3D view, the AR layer, the fleet map (when chosen) and notification toasts. */
function Stage({ rt, loading, layout }: { rt: TwinRuntime; loading: boolean; layout: TwinLayout }) {
  const live = useLiveInfo();
  return (
    <>
      <Viewport rt={rt} loading={loading} layout={layout} live={live} />
      <StageOverlay rt={rt} />
      <FleetStageSlot />
      <NotificationTray />
    </>
  );
}

const lucide = (icon: typeof Cpu) => <Icon icon={icon} />;

/**
 * Wide (≥ 1280) and mid (1024–1279): Scenarios panel · centre (telemetry, lamps, stage, viewbar, Edge–Cloud dock) ·
 * Inspector, transport below. Every panel resizes, collapses to a rail and maximises; nothing overlaps.
 */
function DockedWorkspace({ rt, loading, series, layout, onLoad }: { rt: TwinRuntime; loading: boolean; series: SeriesStore; layout: 'wide' | 'mid'; onLoad: (id: string) => void }) {
  const big = useMemo(() => window.innerWidth >= 1600, []);
  const b = useMemo(() => boundsFor(layout, big), [layout, big]);
  // remembered per viewer and per layout class; mid starts with the left panel folded (its old drawer)
  const leftRaw = usePanel(`twin.${layout}.left`, b.left, { collapsed: layout === 'mid' });
  const rightRaw = usePanel(`twin.${layout}.right`, b.right);
  const dock = usePanel(`twin.${layout}.dock`, DOCK);
  // the panel touched last keeps its room when both do not fit
  const [touched, setTouched] = useState<'left' | 'right'>('right');
  const left = useTouched(leftRaw, () => setTouched('left'));
  const right = useTouched(rightRaw, () => setTouched('right'));
  const work = useRef<HTMLDivElement>(null);
  const width = useElementSize(work, { width: window.innerWidth, height: window.innerHeight }).width;
  const fit = fitPanels(width, CENTRE_MIN, [
    { state: left.state, bounds: left.bounds, priority: touched === 'left' ? 2 : 1 },
    { state: right.state, bounds: right.bounds, priority: touched === 'right' ? 2 : 1 },
  ]);
  // vertical fit: the stage keeps STAGE_MIN_H; the dock gives way first (same rule as the side panels)
  const lower = useRef<HTMLDivElement>(null);
  const lowerH = useElementSize(lower, { width: 800, height: 600 }).height;
  const dockFit = fitPanels(lowerH - VIEWBAR_H, STAGE_MIN_H, [{ state: dock.state, bounds: dock.bounds, priority: 1 }]);
  const lb = useLeftBadges();
  const rb = useRightBadges();
  const leftRail: RailItem[] = [
    { target: LEFT_SECTIONS.scenario, label: 'Scenario', icon: 'scenario' },
    { target: LEFT_SECTIONS.storyline, label: 'Storyline', icon: 'events' },
    { target: LEFT_SECTIONS.faults, label: 'Fault injection', icon: 'fault', badge: lb.faults ? { count: lb.faults, tone: 'neutral', text: `${lb.faults} fault${lb.faults === 1 ? '' : 's'} injected` } : undefined },
    { target: LEFT_SECTIONS.health, label: 'Channel health', icon: 'health', badge: lb.off ? { count: lb.off, tone: 'pending', text: `${lb.off} channel${lb.off === 1 ? '' : 's'} not normal` } : undefined },
  ];
  const rightRail: RailItem[] = [
    { target: RIGHT_SECTIONS.detail, label: 'Scenario detail', icon: 'quality' },
    { target: RIGHT_SECTIONS.events, label: 'Event log', icon: 'events' },
    { target: RIGHT_SECTIONS.alarms, label: 'Alarms', icon: 'alarm', badge: rb.alarms ? { count: rb.alarms, tone: 'alarm', text: `${rb.alarms} active alarm${rb.alarms === 1 ? '' : 's'}` } : undefined },
    { target: RIGHT_SECTIONS.channel, label: 'Channel', icon: 'channel' },
  ];
  const dockRail: RailItem[] = [
    { target: STORY_SECTIONS.edge, label: 'Edge lane', icon: lucide(Cpu) },
    { target: STORY_SECTIONS.link, label: 'Secured link and ledger', icon: lucide(Link2) },
    { target: STORY_SECTIONS.cloud, label: 'Cloud lane', icon: lucide(Cloud) },
  ];
  return (
    <div className="fixed inset-x-0 bottom-0 top-14 flex flex-col bg-void text-text-hi">
      <div ref={work} className="relative isolate flex min-h-0 flex-1">
        <ResizablePanel id="twin-left" title="Scenarios" edge="left" api={left} extent={fit.widths[0]!} forcedCollapsed={fit.forcedCollapsed[0]} rail={leftRail}>
          <LeftRail onLoad={onLoad} />
        </ResizablePanel>
        <div className="twin-center flex min-h-0 min-w-0 flex-1 flex-col">
          <TelemetryStrip />
          <LampsRow />
          <div ref={lower} className="relative flex min-h-0 flex-1 flex-col">
            <div data-region="stage-box" className="relative min-h-0 flex-1">
              <Stage rt={rt} loading={loading} layout={layout} />
            </div>
            <Viewbar />
            <ResizablePanel id="twin-dock" title="Edge and cloud" edge="bottom" api={dock} extent={dockFit.widths[0]!} forcedCollapsed={dockFit.forcedCollapsed[0]} rail={dockRail}>
              <EdgeCloudDock />
            </ResizablePanel>
          </div>
        </div>
        <ResizablePanel id="twin-right" title="Inspector" edge="right" api={right} extent={fit.widths[1]!} forcedCollapsed={fit.forcedCollapsed[1]} rail={rightRail}>
          <Inspector series={series} />
        </ResizablePanel>
      </div>
      <div className="shrink-0 border-t border-line-subtle bg-base">
        <Transport />
      </div>
    </div>
  );
}

/** A panel api whose actions also mark the panel as the one the viewer is using. */
function useTouched(api: PanelApi, touch: () => void): PanelApi {
  const touchRef = useRef(touch);
  touchRef.current = touch;
  const { dispatch } = api;
  const wrapped = useMemo(
    () => (a: PanelAction) => {
      if (a.type !== 'collapse') touchRef.current();
      dispatch(a);
    },
    [dispatch],
  );
  return useMemo(() => ({ ...api, dispatch: wrapped }), [api, wrapped]);
}

/** Below 1024: compact strip · stage · viewbar · transport, and the panels in a bottom sheet (≈ 50 % / 90 %). */
function NarrowWorkspace({ rt, loading, series, onLoad }: { rt: TwinRuntime; loading: boolean; series: SeriesStore; onLoad: (id: string) => void }) {
  const sheet = useSheet('twin.sheet');
  const [tab, setTab] = useState<SheetTab>('story');
  const rb = useRightBadges();
  const tabs = [
    { key: 'story' as const, label: 'Scenario' },
    { key: 'events' as const, label: 'Events' },
    { key: 'edge' as const, label: 'Edge–cloud' },
    { key: 'inspect' as const, label: 'Inspector', badge: rb.alarms ? { count: rb.alarms, text: rb.alarms === 1 ? 'active alarm' : 'active alarms' } : undefined },
    { key: 'health' as const, label: 'Health' },
    { key: 'faults' as const, label: 'Faults' },
  ];
  return (
    <>
      <div className="fixed inset-x-0 bottom-0 top-14 flex flex-col bg-void text-text-hi" style={{ paddingBottom: SHEET_PEEK + 18 }}>
        <CompactStrip />
        <div data-region="stage-box" className="twin-center relative min-h-[240px] flex-1">
          <Stage rt={rt} loading={loading} layout="narrow" />
        </div>
        <CompactViewbar />
        <div className="shrink-0 border-t border-line-subtle bg-base">
          <Transport />
        </div>
      </div>
      <BottomSheet
        id="twin-sheet"
        title="Panels"
        api={sheet}
        peek={SHEET_PEEK}
        header={
          <Tabs
            label="Panels"
            idBase="twin-sheet"
            tabs={tabs}
            value={tab}
            onChange={(k) => {
              setTab(k);
              sheet.open();
            }}
          />
        }
      >
        <div role="tabpanel" id={`twin-sheet-panel-${tab}`} aria-labelledby={`twin-sheet-tab-${tab}`} className="pb-8">
          {tab === 'story' && (
            <>
              <ScenarioPicker onLoad={onLoad} />
              <Storyline />
              <CategoryDetailSection />
            </>
          )}
          {tab === 'events' && <EventLogSection />}
          {tab === 'edge' && <EdgeCloudDock mode="sheet" />}
          {tab === 'inspect' && <InspectorCore series={series} />}
          {tab === 'health' && <HealthMatrix />}
          {tab === 'faults' && <InjectPanel />}
        </div>
      </BottomSheet>
    </>
  );
}
