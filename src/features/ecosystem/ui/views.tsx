/** The four ecosystem detail views. Each regenerates its scenario's model data once per (story, seed). */
import { useMemo, useRef, type ReactNode } from 'react';
import type { DtcEntry, StoryHandle } from '@/story';
import { useStoryTime } from '@/pages/twin/story/hooks';
import { ShapeGlyph } from '@/pages/twin/story/fleet/glyphs';
import { FLEET_STATUS_META, type GlyphShape } from '@/pages/twin/story/fleet/vocab';
import { useElementSize } from '@/ui/hooks/useElementSize';
import { DataTable, EmptyState, type Column } from '@/ui/primitives';
import { TOKENS } from '@/ui/tokens';
import { buildHighwayDetour, DETOUR_STORY_ID, detourSite, type DetourAction, type DetourDecision } from '../model/detour';
import { buildGridOffline, GRID_STORY_ID, gridCharger, type GridAssignment, type GridReason } from '../model/grid';
import { composerRng } from '../model/rng';
import { clock, count } from '../model/text';
import { BACKLOG_TOTAL, buildServiceTriage, TRIAGE_STORY_ID, TRIAGE_T, type CodeSummary } from '../model/triage';
import { batchScoredAt, BATCHES, forecastWarranty, REGIONS, WARRANTY_T, type RiskClass } from '../model/warranty';
import { EdgeCard, KpiTiles, MethodNote, NowCard, Pending, SubHeading } from './parts';

/** Shared frame: Now card, KPI tiles, the story's own section, the method note and the edge card. */
function Shell({ story, children }: { story: StoryHandle; children: (t: number, compact: boolean) => ReactNode }) {
  const t = useStoryTime(4);
  const ref = useRef<HTMLDivElement>(null);
  const width = useElementSize(ref, { width: 340, height: 600 }).width;
  const fleet = story.timeline.payload.fleet;
  return (
    <div ref={ref} className="@container flex flex-col gap-3 pb-4">
      <NowCard story={story} t={t} />
      {fleet ? <KpiTiles fleet={fleet} t={t} duration={story.timeline.durationS} /> : <EmptyState title="No fleet data">This scenario carries no fleet data.</EmptyState>}
      {children(t, width < 420)}
      <SubHeading>Edge · this vehicle</SubHeading>
      <EdgeCard story={story} t={t} />
    </div>
  );
}

const pctCell = (soc01: number) => (soc01 * 100).toFixed(1);
const byNum = <R,>(f: (r: R) => number) => (a: R, b: R) => f(a) - f(b);
const byStr = <R,>(f: (r: R) => string) => (a: R, b: R) => (f(a) < f(b) ? -1 : f(a) > f(b) ? 1 : 0);

// ───────────────────────────── grid offline ─────────────────────────────

const GRID_REASON_WORD: Readonly<Record<GridReason, string>> = {
  'only-option': 'Only open site in range',
  'on-route': 'On route, stall free',
  detour: 'Short detour, stall free',
  queue: 'Waits for a stall',
  none: 'No open site in range',
};
const GRID_PLAN_AT = 56;

export function GridDetail({ story }: { story: StoryHandle }) {
  const seed = story.timeline.seed;
  const sc = useMemo(() => buildGridOffline(composerRng(GRID_STORY_ID, seed), seed), [seed]);
  const all: Column<GridAssignment>[] = [
    { key: 'rank', header: 'Priority', numeric: true, compare: byNum((r) => r.rank), cell: (r) => r.rank },
    { key: 'id', header: 'Vehicle', compare: byStr((r) => r.id), cell: (r) => <span className="num text-data-sm text-text-hi">{r.index === 0 ? `${r.id} (this vehicle)` : r.id}</span> },
    { key: 'soc', header: 'Charge', unit: '%', numeric: true, compare: byNum((r) => sc.inputs[r.index]!.soc), cell: (r) => pctCell(sc.inputs[r.index]!.soc) },
    { key: 'margin', header: 'Margin', unit: 'km', numeric: true, compare: byNum((r) => r.marginKm), cell: (r) => r.marginKm.toFixed(0) },
    { key: 'site', header: 'New site', compare: byStr((r) => r.chargerId ?? ''), cell: (r) => (r.chargerId ? gridCharger(r.chargerId).label : '—') },
    { key: 'detour', header: 'Detour', unit: 'km', numeric: true, compare: byNum((r) => r.detourKm), cell: (r) => r.detourKm.toFixed(0) },
    { key: 'arrival', header: 'Arrival', unit: '%', numeric: true, compare: byNum((r) => r.arrivalSoc), cell: (r) => pctCell(r.arrivalSoc) },
    { key: 'wait', header: 'Wait', unit: 'min', numeric: true, compare: byNum((r) => r.waitMin), cell: (r) => r.waitMin.toFixed(0) },
    { key: 'reason', header: 'Why', cell: (r) => <span className="text-pretty text-text-mid">{GRID_REASON_WORD[r.reason]}</span> },
  ];
  const compactKeys = new Set(['rank', 'id', 'site', 'arrival', 'reason']);
  return (
    <Shell story={story}>
      {(t, compact) => (
        <>
          <SubHeading>Re-routing plan</SubHeading>
          {t < GRID_PLAN_AT ? (
            <Pending at={GRID_PLAN_AT} what="The re-routing plan" />
          ) : (
            <div className="px-4">
              <DataTable caption="Re-routing plan, most urgent first, synthetic data" columns={compact ? all.filter((c) => compactKeys.has(c.key)) : all} rows={sc.plan.assignments} rowKey={(r) => r.id} defaultSort={{ key: 'rank', dir: 'asc' }} />
            </div>
          )}
          <MethodNote>
            Vehicles whose planned site went offline are ranked by charge margin: range left beyond the nearest open site they can reach. Each takes the open site with the lowest cost: detour in km, plus wait in minutes, plus a penalty for arriving below 15 %. Stalls run out in that order, so low-charge vehicles get the near stalls.
          </MethodNote>
        </>
      )}
    </Shell>
  );
}

// ───────────────────────────── highway detour ─────────────────────────────

const DETOUR_ACTION_WORD: Readonly<Record<DetourAction, string>> = { keep: 'Keep the plan', eco: 'Eco advice', 'top-up': 'Top-up before the pass', summit: 'Charge at Nandi Hills station', none: 'No safe plan' };
const DETOUR_PLAN_AT = 30;

export function DetourDetail({ story }: { story: StoryHandle }) {
  const seed = story.timeline.seed;
  const sc = useMemo(() => buildHighwayDetour(composerRng(DETOUR_STORY_ID, seed), seed), [seed]);
  const all: Column<DetourDecision>[] = [
    { key: 'rank', header: 'Priority', numeric: true, compare: byNum((r) => r.rank), cell: (r) => r.rank },
    { key: 'id', header: 'Vehicle', compare: byStr((r) => r.id), cell: (r) => <span className="num text-data-sm text-text-hi">{r.index === 0 ? `${r.id} (this vehicle)` : r.id}</span> },
    { key: 'soc', header: 'Charge', unit: '%', numeric: true, compare: byNum((r) => sc.defs[r.index]!.socPlan), cell: (r) => pctCell(sc.defs[r.index]!.socPlan) },
    { key: 'now', header: 'Arrival now', unit: '%', numeric: true, compare: byNum((r) => r.arrivalNow), cell: (r) => pctCell(r.arrivalNow) },
    { key: 'eco', header: 'With eco', unit: '%', numeric: true, compare: byNum((r) => r.arrivalEco), cell: (r) => pctCell(r.arrivalEco) },
    { key: 'action', header: 'Plan', compare: byStr((r) => r.action), cell: (r) => <span className="text-pretty text-text-hi">{r.siteId && r.action === 'top-up' ? `Top-up at ${detourSite(r.siteId).label}` : DETOUR_ACTION_WORD[r.action]}</span> },
    { key: 'target', header: 'Charge to', unit: '%', numeric: true, compare: byNum((r) => (r.siteId ? r.targetSoc : 0)), cell: (r) => (r.siteId ? pctCell(r.targetSoc) : '—') },
    { key: 'wait', header: 'Wait', unit: 'min', numeric: true, compare: byNum((r) => r.waitMin), cell: (r) => r.waitMin.toFixed(0) },
  ];
  const compactKeys = new Set(['rank', 'id', 'now', 'action']);
  return (
    <Shell story={story}>
      {(t, compact) => (
        <>
          <SubHeading>Energy check</SubHeading>
          {t < DETOUR_PLAN_AT ? (
            <Pending at={DETOUR_PLAN_AT} what="The energy check" />
          ) : (
            <div className="px-4">
              <DataTable caption="Energy check and new plans, lowest margin first, synthetic data" columns={compact ? all.filter((c) => compactKeys.has(c.key)) : all} rows={sc.plan.decisions} rowKey={(r) => r.id} defaultSort={{ key: 'rank', dir: 'asc' }} />
            </div>
          )}
          <MethodNote>
            Energy to the planned site via the pass: 0.17 kWh/km on the highway, 0.16 kWh/km on the pass and 0.0047 kWh per metre of climb, with no credit for the descent. A plan must arrive with 10 %. Eco advice (90 km/h, climate in eco mode) saves 12 % of the distance energy.
          </MethodNote>
        </>
      )}
    </Shell>
  );
}

// ───────────────────────────── service triage ─────────────────────────────

const DTC_SEVERITY_META: Readonly<Record<DtcEntry['severity'], { word: string; shape: GlyphShape; color: string }>> = {
  critical: { word: 'Critical', shape: 'triangle', color: TOKENS.state.ALARM },
  high: { word: 'High', shape: 'half', color: TOKENS.state.PENDING },
  medium: { word: 'Medium', shape: 'diamond-hollow', color: TOKENS.accent },
  low: { word: 'Low', shape: 'ring', color: TOKENS.textDim },
};

export function TriageDetail({ story }: { story: StoryHandle }) {
  const seed = story.timeline.seed;
  const sc = useMemo(() => buildServiceTriage(composerRng(TRIAGE_STORY_ID, seed), seed), [seed]);
  const cols = (showTriage: boolean): Column<CodeSummary>[] => [
    { key: 'rank', header: 'Priority', numeric: true, compare: byNum((r) => r.rank), cell: (r) => (showTriage ? r.rank : '—') },
    {
      key: 'code',
      header: 'DTC',
      compare: byStr((r) => r.code),
      cell: (r) => (
        <span>
          <span className="num text-data-sm text-text-hi">{r.code}</span>
          <span className="block text-pretty text-caption text-text-mid">{r.title}</span>
        </span>
      ),
    },
    {
      key: 'severity',
      header: 'Severity',
      compare: byNum((r) => ['critical', 'high', 'medium', 'low'].indexOf(r.severity)),
      cell: (r) => (
        <span className="inline-flex items-center gap-1.5 text-text-hi">
          <ShapeGlyph shape={DTC_SEVERITY_META[r.severity].shape} color={DTC_SEVERITY_META[r.severity].color} />
          {DTC_SEVERITY_META[r.severity].word}
          {r.safety ? <span className="text-caption text-text-mid">· safety</span> : null}
        </span>
      ),
    },
    { key: 'vehicles', header: 'Vehicles', numeric: true, compare: byNum((r) => r.vehicles), cell: (r) => count(r.vehicles) },
    { key: 'booking', header: 'Booking order', unit: 'days', numeric: true, compare: byNum((r) => r.bookingMeanDays), cell: (r) => r.bookingMeanDays.toFixed(0) },
    {
      key: 'triage',
      header: 'Triage',
      unit: 'days',
      numeric: true,
      compare: byNum((r) => r.triageMeanDays ?? 999),
      cell: (r) => (!showTriage ? '—' : r.triageMeanDays === null ? <span className="font-sans text-text-mid">Held for part</span> : r.triageMeanDays.toFixed(0)),
    },
  ];
  const compactKeys = new Set(['rank', 'code', 'booking', 'triage']);
  return (
    <Shell story={story}>
      {(t, compact) => {
        const showTriage = t >= TRIAGE_T.decide;
        const columns = cols(showTriage);
        return (
          <>
            <SubHeading>Repair priority by DTC</SubHeading>
            <div className="px-4">
              <DataTable caption={`Mean wait per DTC for ${count(BACKLOG_TOTAL)} vehicles, booking order and triage, synthetic data`} columns={compact ? columns.filter((c) => compactKeys.has(c.key)) : columns} rows={sc.summary.byCode} rowKey={(r) => r.code} defaultSort={{ key: 'rank', dir: 'asc' }} />
            </div>
            {showTriage ? null : <Pending at={TRIAGE_T.decide} what="The triage order" />}
            <MethodNote>
              Triage order: safety-relevant codes first, then DTC severity, drivability (no-start and no-drive first), the shorter job and finally the booking date. Vehicles that need the late battery module wait at home with a remote power limit instead of holding a bay. Capacity: 600 high-voltage technician hours per week.
            </MethodNote>
          </>
        );
      }}
    </Shell>
  );
}

// ───────────────────────────── warranty forecast ─────────────────────────────

const RISK_META: Readonly<Record<RiskClass, { word: string; shape: GlyphShape; color: string }>> = {
  high: { word: 'High', shape: FLEET_STATUS_META.critical.shape, color: FLEET_STATUS_META.critical.color },
  elevated: { word: 'Elevated', shape: FLEET_STATUS_META.watch.shape, color: FLEET_STATUS_META.watch.color },
  low: { word: 'Low', shape: FLEET_STATUS_META.ok.shape, color: FLEET_STATUS_META.ok.color },
};
const RiskCell = ({ risk, rel }: { risk: RiskClass; rel: number }) => (
  <span className="inline-flex items-center gap-1.5 text-text-hi">
    <ShapeGlyph shape={RISK_META[risk].shape} color={RISK_META[risk].color} />
    {RISK_META[risk].word}
    <span className="num text-data-xs text-text-dim">{`${rel.toFixed(1)}×`}</span>
  </span>
);
const keur = (eur: number) => Math.round(eur / 1000).toString();

export function WarrantyDetail({ story }: { story: StoryHandle }) {
  const f = useMemo(() => forecastWarranty(), []);
  type BatchRow = WarrantyRow & { p0a7f: number; p0a80: number };
  type WarrantyRow = { key: string; label: string; vehicles: number; claims: number; cost: number; relativeRisk: number; risk: RiskClass };
  const batchRows: BatchRow[] = f.byBatch.map((b) => {
    const src = BATCHES.find((x) => x.id === b.batch)!;
    return { key: b.batch, label: b.batch, vehicles: b.vehicles, claims: b.claims, cost: b.cost, relativeRisk: b.relativeRisk, risk: b.risk, p0a7f: src.p0a7fPer1000, p0a80: src.p0a80Per1000 };
  });
  const regionRows: WarrantyRow[] = f.byRegion.map((r) => {
    const src = REGIONS.find((x) => x.id === r.region)!;
    return { key: r.region, label: `${src.label} · ${src.climate}`, vehicles: r.vehicles, claims: r.claims, cost: r.cost, relativeRisk: r.relativeRisk, risk: r.risk };
  });
  const batchCols: Column<BatchRow>[] = [
    { key: 'label', header: 'Batch', compare: byStr((r) => r.label), cell: (r) => <span className="num text-data-sm text-text-hi">{r.label}</span> },
    { key: 'vehicles', header: 'Vehicles', numeric: true, compare: byNum((r) => r.vehicles), cell: (r) => count(r.vehicles) },
    { key: 'p0a7f', header: 'P0A7F', unit: 'per 1000', numeric: true, compare: byNum((r) => r.p0a7f), cell: (r) => r.p0a7f.toFixed(1) },
    { key: 'p0a80', header: 'P0A80', unit: 'per 1000', numeric: true, compare: byNum((r) => r.p0a80), cell: (r) => r.p0a80.toFixed(1) },
    { key: 'claims', header: 'Claims', unit: '12 months', numeric: true, compare: byNum((r) => r.claims), cell: (r) => r.claims.toFixed(0) },
    { key: 'cost', header: 'Cost', unit: 'k€', numeric: true, compare: byNum((r) => r.cost), cell: (r) => keur(r.cost) },
    { key: 'risk', header: 'Risk', compare: byNum((r) => r.relativeRisk), cell: (r) => <RiskCell risk={r.risk} rel={r.relativeRisk} /> },
  ];
  const regionCols: Column<WarrantyRow>[] = [
    { key: 'label', header: 'Region', compare: byStr((r) => r.label), cell: (r) => <span className="text-text-hi">{r.label}</span> },
    { key: 'vehicles', header: 'Vehicles', numeric: true, compare: byNum((r) => r.vehicles), cell: (r) => count(r.vehicles) },
    { key: 'claims', header: 'Claims', unit: '12 months', numeric: true, compare: byNum((r) => r.claims), cell: (r) => r.claims.toFixed(0) },
    { key: 'cost', header: 'Cost', unit: 'k€', numeric: true, compare: byNum((r) => r.cost), cell: (r) => keur(r.cost) },
    { key: 'risk', header: 'Risk', compare: byNum((r) => r.relativeRisk), cell: (r) => <RiskCell risk={r.risk} rel={r.relativeRisk} /> },
  ];
  const compactBatch = new Set(['label', 'claims', 'cost', 'risk']);
  const compactRegion = new Set(['label', 'claims', 'risk']);
  return (
    <Shell story={story}>
      {(t, compact) => {
        const scored = batchRows.filter((_, i) => t >= batchScoredAt(i));
        return (
          <>
            <SubHeading>Forecast by cell batch</SubHeading>
            {scored.length === 0 ? (
              <Pending at={batchScoredAt(0)} what="The first batch score" />
            ) : (
              <div className="px-4">
                <DataTable caption="Battery warranty forecast per cell batch, next 12 months, synthetic data" columns={compact ? batchCols.filter((c) => compactBatch.has(c.key)) : batchCols} rows={scored} rowKey={(r) => r.key} defaultSort={{ key: 'risk', dir: 'desc' }} />
              </div>
            )}
            <SubHeading>Forecast by region</SubHeading>
            {t < WARRANTY_T.complete ? (
              <Pending at={WARRANTY_T.complete} what="The regional forecast" />
            ) : (
              <>
                <div className="px-4">
                  <DataTable caption="Battery warranty forecast per climate region, next 12 months, synthetic data" columns={compact ? regionCols.filter((c) => compactRegion.has(c.key)) : regionCols} rows={regionRows} rowKey={(r) => r.key} defaultSort={{ key: 'risk', dir: 'desc' }} />
                </div>
                <p className="px-4 pt-2 text-body-sm text-text-mid">
                  Total <span className="num text-text-hi">{f.claims.toFixed(0)}</span> claims; expected <span className="num text-text-hi">{(f.cost / 1e6).toFixed(2)}{' '}M€</span>, planning band{' '}
                  <span className="num text-text-hi">
                    {(f.costLow / 1e6).toFixed(2)}–{(f.costHigh / 1e6).toFixed(2)}{' '}M€
                  </span>
                  .
                </p>
              </>
            )}
            <MethodNote>
              Claims = vehicles × (P0A7F rate × 0.55 + P0A80 rate × 0.9) per 1000 × climate factor × fast-charge factor × 1.3 for ageing. Cost per claim: 2400 € (P0A7F), 9800 € (P0A80); the band is 0.8–1.25 times the expected cost. Forecast at {clock(WARRANTY_T.complete)}.
            </MethodNote>
          </>
        );
      }}
    </Shell>
  );
}

/** Any other ecosystem story: the shared frame only. */
export function GenericDetail({ story }: { story: StoryHandle }) {
  return (
    <Shell story={story}>
      {() => null}
    </Shell>
  );
}
