/**
 * /dtc: the DTC → simulation library for service centres. Search a code, see the exact part on the 3D car and a
 * simulation of that part's failure.
 */
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useNavigate, useSearch } from '@tanstack/react-router';
import { Activity, ListChecks, ListFilter, MapPin, Play, Wrench } from 'lucide-react';
import { TITLES } from '@/app/nav';
import type { DtcEntry } from '@/story/contracts';
import { ALL_DTCS, dtcInfo } from '@/story/dtc';
import type { CarModelId, VehicleModelStatus } from '@/three/car';
import { BottomSheet, fitPanels, readStored, ResizablePanel, Tabs, usePanel, useSheet, writeStored, type PanelAction, type PanelApi, type PanelBounds, type RailItem } from '@/ui/panels';
import { Icon } from '@/ui/primitives';
import { useElementSize } from '@/ui/hooks/useElementSize';
import { PageHeader } from '../shared/PageHeader';
import { ServiceModeSwitch } from '../shared/ServiceModeSwitch';
import { useDtcLayout, usePrefersReducedMotion, useSlashFocus } from './hooks';
import { PART_VIEW } from './partView';
import { rankCodes, resolveEnter } from './search';
import { useSimClock } from './sims/useSimClock';
import { CodeDetail, type DetailSelection } from './ui/CodeDetail';
import { CodeList, resultsStatus } from './ui/CodeList';
import { PartBar } from './ui/PartBar';
import { PartStage } from './ui/PartStage';
import { SearchBox } from './ui/SearchBox';
import { SimPanel, SimTransport } from './ui/SimPanel';
import { codeSearch, DEFAULT_CODE, parseCodeParam, selectionFor } from './url';
import './dtclib.css';

// ───────────────────────────── layout constants ─────────────────────────────

const RAIL = 44;
/** The centre column never gets narrower than this: side panels shrink, then fold to their rails. */
const CENTRE_MIN = 560;
/** The stage keeps at least this height: the simulation panel shrinks, then folds to its rail. */
const STAGE_MIN_H = 220;
/** Sheet height at peek (grabber + tab row), and the page's reserve under the content. */
const SHEET_PEEK = 56;
const SHEET_RESERVE = 74;
const SIM_BOUNDS: PanelBounds = { min: 180, max: 420, initial: 240, rail: RAIL };

function boundsFor(layout: 'wide' | 'mid', big: boolean): { codes: PanelBounds; detail: PanelBounds } {
  if (layout === 'wide')
    return {
      codes: { min: 260, max: 480, initial: big ? 320 : 280, rail: RAIL },
      detail: { min: 320, max: 560, initial: big ? 400 : 360, rail: RAIL },
    };
  return { codes: { min: 260, max: 400, initial: 280, rail: RAIL }, detail: { min: 320, max: 480, initial: 360, rail: RAIL } };
}

const lucide = (icon: typeof Activity) => <Icon icon={icon} />;
const CODES_RAIL: readonly RailItem[] = [{ target: 'dtclib-results-status', label: 'Codes', icon: lucide(ListFilter) }];
const DETAIL_RAIL: readonly RailItem[] = [
  { target: 'dtclib-sec-where', label: 'Where it is', icon: lucide(MapPin) },
  { target: 'dtclib-sec-causes', label: 'Likely causes', icon: lucide(Activity) },
  { target: 'dtclib-sec-rules', label: 'Edge rules', icon: lucide(ListChecks) },
  { target: 'dtclib-sec-paths', label: 'Resolution paths', icon: lucide(Wrench) },
  { target: 'dtclib-sec-twin', label: 'Play on the twin', icon: lucide(Play) },
];
const SIM_RAIL: readonly RailItem[] = [{ target: 'dtclib-sim-heading', label: 'Part simulation', icon: lucide(Activity) }];

// ───────────────────────────── stored choices ─────────────────────────────

const MODEL_KEY = 'dtc.model';
const TURNTABLE_KEY = 'dtc.turntable';
const readModel = (): CarModelId => {
  const v = readStored(MODEL_KEY);
  return v === 'concept' ? 'concept' : 'q1';
};
/** The turntable starts off; it is a viewer choice that is remembered. */
const readTurntable = (): boolean => readStored(TURNTABLE_KEY) === true;

// ───────────────────────────── page ─────────────────────────────

/** What the active layout does when the page asks for a panel-level reaction. */
interface LayoutBehavior {
  /** a code was picked in the list or the detail */
  picked(code: string): void;
  /** the search text changed: make the results visible */
  searched(): void;
  /** move focus to the first result row */
  focusRows(): void;
}

interface LayoutProps {
  selection: DetailSelection;
  entry: DtcEntry | null;
  query: string;
  ranked: ReturnType<typeof rankCodes>;
  reduced: boolean;
  model: CarModelId;
  onModel(m: CarModelId): void;
  modelStatus: VehicleModelStatus;
  onModelStatus(s: VehicleModelStatus): void;
  xray: boolean;
  onXray(v: boolean): void;
  turntable: boolean;
  onTurntable(v: boolean): void;
  frameSeq: number;
  onFrame(): void;
  onUserControl(): void;
  onPicked(code: string): void;
  header: ReactNode;
  behavior: { current: LayoutBehavior | null };
  inputRef: { current: HTMLInputElement | null };
}

export default function DtcPage() {
  const { code } = useSearch({ from: '/dtc' });
  const navigate = useNavigate();
  const layout = useDtcLayout();
  const reduced = usePrefersReducedMotion();
  const param = parseCodeParam(code);
  const selected = selectionFor(param);
  const entry = selected ? dtcInfo(selected) : null;
  const selection: DetailSelection = param.kind === 'unknown' ? { kind: 'unknown', code: param.code, wellFormed: param.wellFormed } : { kind: 'known', code: selected ?? DEFAULT_CODE };

  // a missing code is the default code, in the URL too
  const missing = param.kind === 'none';
  useEffect(() => {
    if (missing) void navigate({ to: '/dtc', search: { code: DEFAULT_CODE }, replace: true });
  }, [missing, navigate]);

  const openCode = useCallback((c: string) => void navigate({ to: '/dtc', search: codeSearch(c) }), [navigate]);

  // search
  const [query, setQuery] = useState('');
  const ranked = useMemo(() => rankCodes(query), [query]);
  const inputRef = useRef<HTMLInputElement | null>(null);
  useSlashFocus(inputRef);
  const behavior = useRef<LayoutBehavior | null>(null);
  const onQuery = useCallback((v: string) => {
    setQuery(v);
    behavior.current?.searched();
  }, []);
  const onPicked = useCallback((c: string) => behavior.current?.picked(c), []);
  const onEnter = useCallback(() => {
    const r = resolveEnter(query);
    if (r.kind === 'none') return;
    openCode(r.code);
    if (r.kind === 'open') {
      behavior.current?.picked(r.code);
      inputRef.current?.select();
    }
  }, [query, openCode]);
  const onArrowDown = useCallback(() => behavior.current?.focusRows(), []);

  // 3D choices
  const [model, setModelState] = useState<CarModelId>(readModel);
  const [modelStatus, setModelStatus] = useState<VehicleModelStatus>('ready');
  const [turntable, setTurntableState] = useState<boolean>(readTurntable);
  const [xrayOverride, setXrayOverride] = useState<{ code: string; on: boolean } | null>(null);
  const [frameSeq, setFrameSeq] = useState(0);
  const setModel = useCallback((m: CarModelId) => {
    setModelState(m);
    writeStored(MODEL_KEY, m);
  }, []);
  const setTurntable = useCallback((v: boolean) => {
    setTurntableState(v);
    writeStored(TURNTABLE_KEY, v);
  }, []);
  const onUserControl = useCallback(() => setTurntable(false), [setTurntable]);
  const onFrame = useCallback(() => setFrameSeq((n) => n + 1), []);
  const xray = entry ? (xrayOverride && xrayOverride.code === entry.code ? xrayOverride.on : PART_VIEW[entry.part].xray) : false;
  const onXray = useCallback((on: boolean) => setXrayOverride(entry ? { code: entry.code, on } : null), [entry]);

  // document title
  useEffect(() => {
    document.title = entry ? `${entry.code} · ${TITLES['/dtc']}` : TITLES['/dtc']!;
  }, [entry]);

  // announcements: the selection (not on first render) and the results count after typing stops
  const [selNote, setSelNote] = useState('');
  const firstSel = useRef(true);
  const selKey = missing ? '' : selection.code;
  useEffect(() => {
    if (firstSel.current) {
      firstSel.current = false;
      return;
    }
    if (!selKey) return;
    const e = dtcInfo(selKey);
    setSelNote(e ? `Opened ${e.code}: ${e.title}` : `${selKey} is not in this library`);
  }, [selKey]);
  const [countNote, setCountNote] = useState('');
  useEffect(() => {
    if (!query.trim()) {
      setCountNote('');
      return;
    }
    const id = window.setTimeout(() => setCountNote(resultsStatus(query, ranked.length, ALL_DTCS.length)), 400);
    return () => window.clearTimeout(id);
  }, [query, ranked.length]);

  const narrow = layout === 'narrow';
  const header = (
    <PageHeader
      title="DTC library"
      description={narrow ? 'Find a code, see the part, watch the failure. Synthetic data.' : 'Search a trouble code to see where the part sits and watch its failure simulated. Synthetic data.'}
      right={
        <div className="flex w-full flex-wrap items-center gap-3 lg:w-auto lg:flex-nowrap">
          <SearchBox className="w-full lg:w-64 xl:w-96" value={query} onChange={onQuery} onEnter={onEnter} onArrowDown={onArrowDown} inputRef={inputRef} />
          <ServiceModeSwitch />
        </div>
      }
    />
  );
  const props: LayoutProps = {
    selection,
    entry,
    query,
    ranked,
    reduced,
    model,
    onModel: setModel,
    modelStatus,
    onModelStatus: setModelStatus,
    xray,
    onXray,
    turntable,
    onTurntable: setTurntable,
    frameSeq,
    onFrame,
    onUserControl,
    onPicked,
    header,
    behavior,
    inputRef,
  };
  return (
    <>
      {narrow ? <NarrowLayout {...props} /> : <DockedLayout {...props} layout={layout} />}
      <p className="sr-only" aria-live="polite">
        {selNote}
      </p>
      <p className="sr-only" aria-live="polite">
        {countNote}
      </p>
    </>
  );
}

// ───────────────────────────── docked (wide and mid) ─────────────────────────────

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

function DockedLayout({ layout, ...p }: LayoutProps & { layout: 'wide' | 'mid' }) {
  const big = useMemo(() => window.innerWidth >= 1440, []);
  const b = useMemo(() => boundsFor(layout, big), [layout, big]);
  const codesRaw = usePanel(`dtc.${layout}.codes`, b.codes, { collapsed: layout === 'mid' });
  const detailRaw = usePanel(`dtc.${layout}.detail`, b.detail);
  const sim = usePanel(`dtc.${layout}.sim`, SIM_BOUNDS);
  const [touched, setTouched] = useState<'codes' | 'detail'>('detail');
  const codes = useTouched(codesRaw, () => setTouched('codes'));
  const detail = useTouched(detailRaw, () => setTouched('detail'));

  const work = useRef<HTMLDivElement>(null);
  const width = useElementSize(work, { width: window.innerWidth, height: window.innerHeight }).width;
  const fit = fitPanels(width, CENTRE_MIN, [
    { state: codes.state, bounds: codes.bounds, priority: touched === 'codes' ? 2 : 1 },
    { state: detail.state, bounds: detail.bounds, priority: touched === 'detail' ? 2 : 1 },
  ]);
  const centre = useRef<HTMLDivElement>(null);
  const bar = useRef<HTMLDivElement>(null);
  const centreH = useElementSize(centre, { width: 800, height: 600 }).height;
  const barH = useElementSize(bar, { width: 800, height: 56 }).height;
  const simFit = fitPanels(centreH - barH, STAGE_MIN_H, [{ state: sim.state, bounds: sim.bounds, priority: 1 }]);

  const simActive = sim.state.maximised || (!sim.state.collapsed && !simFit.forcedCollapsed[0]);
  const clock = useSimClock(p.entry, { reduced: p.reduced, active: simActive });

  const { behavior, inputRef } = p;
  const codesDispatch = codes.dispatch;
  const codesCollapsed = codes.state.collapsed || !!fit.forcedCollapsed[0];
  useEffect(() => {
    behavior.current = {
      picked: () => {
        if (layout === 'mid') codesDispatch({ type: 'collapse' });
      },
      searched: () => {
        if (layout === 'mid' && codesCollapsed) codesDispatch({ type: 'expand' });
      },
      focusRows: () => {
        const go = () => document.querySelector<HTMLElement>('[data-dtclib-row]')?.focus();
        if (codesCollapsed) {
          codesDispatch({ type: 'expand' });
          requestAnimationFrame(() => requestAnimationFrame(go));
        } else go();
      },
    };
    return () => {
      behavior.current = null;
    };
  }, [behavior, layout, codesDispatch, codesCollapsed]);

  return (
    <div className="fixed inset-x-0 bottom-0 top-14 flex flex-col bg-void text-text-hi">
      {p.header}
      <div ref={work} className="relative isolate flex min-h-0 flex-1">
        <ResizablePanel id="dtclib-codes" title="Codes" edge="left" api={codes} extent={fit.widths[0]!} forcedCollapsed={fit.forcedCollapsed[0]} rail={CODES_RAIL}>
          <CodeList query={p.query} ranked={p.ranked} total={ALL_DTCS.length} onPicked={p.onPicked} onExitTop={() => inputRef.current?.focus()} />
        </ResizablePanel>
        <div ref={centre} className="relative flex min-h-0 min-w-0 flex-1 flex-col">
          <div className="relative min-h-0 flex-1">
            <PartStage
              entry={p.entry}
              model={p.model}
              xray={p.xray}
              turntable={p.turntable && !p.reduced}
              frameSeq={p.frameSeq}
              reduced={p.reduced}
              onFrame={p.onFrame}
              onModelStatus={p.onModelStatus}
              onUserControl={p.onUserControl}
            />
          </div>
          <div ref={bar}>
            <PartBar
              entry={p.entry}
              model={p.model}
              onModel={p.onModel}
              modelStatus={p.modelStatus}
              xray={p.xray}
              onXray={p.onXray}
              turntable={p.turntable}
              onTurntable={p.onTurntable}
              reduced={p.reduced}
              onFrame={p.onFrame}
              compact={false}
            />
          </div>
          <ResizablePanel
            id="dtclib-sim"
            title="Part simulation"
            edge="bottom"
            api={sim}
            extent={simFit.widths[0]!}
            forcedCollapsed={simFit.forcedCollapsed[0]}
            rail={SIM_RAIL}
            headerRight={<SimTransport clock={clock} />}
          >
            <SimPanel clock={clock} entry={p.entry} mode="panel" />
          </ResizablePanel>
        </div>
        <ResizablePanel id="dtclib-detail" title="Code detail" edge="right" api={detail} extent={fit.widths[1]!} forcedCollapsed={fit.forcedCollapsed[1]} rail={DETAIL_RAIL}>
          <CodeDetail selection={p.selection} entry={p.entry} onFramePart={p.onFrame} onPicked={p.onPicked} />
        </ResizablePanel>
      </div>
    </div>
  );
}

// ───────────────────────────── narrow (phones) ─────────────────────────────

type SheetTab = 'codes' | 'detail' | 'sim';
const SHEET_TABS = [
  { key: 'codes' as const, label: 'Codes' },
  { key: 'detail' as const, label: 'Detail' },
  { key: 'sim' as const, label: 'Simulation' },
];

function NarrowLayout(p: LayoutProps) {
  const sheet = useSheet('dtc.sheet');
  const [tab, setTab] = useState<SheetTab>('codes');
  const clock = useSimClock(p.entry, { reduced: p.reduced, active: tab === 'sim' && sheet.index > 0 });
  const { behavior, inputRef } = p;
  const open = sheet.open;
  const changeTab = useCallback(
    (k: SheetTab) => {
      setTab(k);
      open();
    },
    [open],
  );
  useEffect(() => {
    behavior.current = {
      picked: () => changeTab('detail'),
      searched: () => changeTab('codes'),
      focusRows: () => {
        changeTab('codes');
        requestAnimationFrame(() => requestAnimationFrame(() => document.querySelector<HTMLElement>('[data-dtclib-row]')?.focus()));
      },
    };
    return () => {
      behavior.current = null;
    };
  }, [behavior, changeTab]);
  return (
    <>
      <div className="fixed inset-x-0 bottom-0 top-14 flex flex-col bg-void text-text-hi" style={{ paddingBottom: SHEET_RESERVE }}>
        {p.header}
        <div className="relative min-h-60 flex-1">
          <PartStage
            entry={p.entry}
            model={p.model}
            xray={p.xray}
            turntable={p.turntable && !p.reduced}
            frameSeq={p.frameSeq}
            reduced={p.reduced}
            onFrame={p.onFrame}
            onModelStatus={p.onModelStatus}
            onUserControl={p.onUserControl}
          />
        </div>
        <PartBar
          entry={p.entry}
          model={p.model}
          onModel={p.onModel}
          modelStatus={p.modelStatus}
          xray={p.xray}
          onXray={p.onXray}
          turntable={p.turntable}
          onTurntable={p.onTurntable}
          reduced={p.reduced}
          onFrame={p.onFrame}
          compact
        />
      </div>
      <BottomSheet
        id="dtclib-sheet"
        title="DTC panels"
        api={sheet}
        peek={SHEET_PEEK}
        header={<Tabs label="DTC panels" idBase="dtclib-sheet" tabs={SHEET_TABS} value={tab} onChange={changeTab} />}
      >
        <div role="tabpanel" id={`dtclib-sheet-panel-${tab}`} aria-labelledby={`dtclib-sheet-tab-${tab}`} className="pb-8">
          {tab === 'codes' ? (
            <CodeList query={p.query} ranked={p.ranked} total={ALL_DTCS.length} onPicked={p.onPicked} onExitTop={() => inputRef.current?.focus()} />
          ) : tab === 'detail' ? (
            <CodeDetail selection={p.selection} entry={p.entry} onFramePart={p.onFrame} onPicked={p.onPicked} />
          ) : (
            <SimPanel clock={clock} entry={p.entry} mode="sheet" />
          )}
        </div>
      </BottomSheet>
    </>
  );
}
