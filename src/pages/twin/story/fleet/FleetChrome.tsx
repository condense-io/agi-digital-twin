/**
 * The fleet stage's header (title or the selected vehicle, Map | List switch) and footer (KPIs and the legend).
 * Both are docked rows: they never float over the map.
 */
import { useRef, useState } from 'react';
import { X } from 'lucide-react';
import type { FleetStatus } from '@/story/contracts';
import { Popover, Segmented } from '@/ui/panels';
import { Button, IconButton, Icon, SourceChip } from '@/ui/primitives';
import { TOKENS } from '@/ui/tokens';
import { StatusGlyph } from './glyphs';
import { FLEET_STATUS_META, socText } from './vocab';

export type FleetView = 'map' | 'list';
const VIEW_OPTIONS = [
  { value: 'map' as const, label: 'Map', title: 'Schematic map of the fleet' },
  { value: 'list' as const, label: 'List', title: 'Every vehicle and site in tables' },
];

export interface SelectedVehicle {
  id: string;
  label: string;
  group?: string;
  status: FleetStatus;
  soc?: number;
  note?: string;
  focus: boolean;
}

/** "Q1-4821 (this vehicle) · Re-routed · state of charge 18.0 % · Eastbound · To Hillcrest: 12 km" */
export function selectionSentence(v: SelectedVehicle): string {
  const parts = [v.focus ? `${v.id} (this vehicle)` : v.id, FLEET_STATUS_META[v.status].word];
  if (v.soc !== undefined && Number.isFinite(v.soc)) parts.push(`state of charge ${socText(v.soc)}`);
  if (v.group) parts.push(v.group);
  if (v.note) parts.push(v.note);
  return parts.join(' · ');
}

export function FleetHeader({ title, titleId, view, onView, selected, onClear }: { title: string; titleId: string; view: FleetView; onView: (v: FleetView) => void; selected: SelectedVehicle | null; onClear: () => void }) {
  return (
    <div className="flex min-h-10 shrink-0 flex-wrap items-center gap-x-3 gap-y-1 border-b border-line-subtle bg-base px-3 py-1.5">
      <h2 id={titleId} className={selected ? 'sr-only' : 'min-w-0 text-title-sm text-text-hi'}>
        {title}
      </h2>
      {selected ? (
        <p className="flex min-w-0 flex-1 flex-wrap items-center gap-x-2 gap-y-0.5 text-body-sm">
          <StatusGlyph status={selected.status} />
          <span className="num text-data-sm text-text-hi">{selected.id}</span>
          {selected.focus ? <span className="text-caption text-text-mid">This vehicle</span> : null}
          <span className="text-text-hi">{FLEET_STATUS_META[selected.status].word}</span>
          {selected.soc !== undefined ? <span className="num text-data-sm text-text-mid">{socText(selected.soc)}</span> : null}
          {selected.group ? <span className="text-text-dim">{selected.group}</span> : null}
          {selected.note ? <span className="text-pretty text-text-mid">{selected.note}</span> : null}
        </p>
      ) : (
        <SourceChip className="@max-[560px]:hidden" />
      )}
      <div className="ml-auto flex shrink-0 items-center gap-1">
        {selected ? <IconButton label="Clear the selected vehicle" size="sm" icon={<Icon icon={X} />} onClick={onClear} /> : null}
        <Segmented<FleetView> size="sm" label="Fleet view" value={view} options={VIEW_OPTIONS} onChange={onView} />
      </div>
    </div>
  );
}

function LegendItems({ statuses, counts, hasFocus, hasRoutes }: { statuses: readonly FleetStatus[]; counts: ReadonlyMap<FleetStatus, number>; hasFocus: boolean; hasRoutes: boolean }) {
  return (
    <>
      {statuses.map((s) => (
        <li key={s} className="flex items-center gap-1.5 text-caption text-text-mid">
          <StatusGlyph status={s} />
          <span>{FLEET_STATUS_META[s].word}</span>
          <span className="num text-data-xs text-text-dim">{counts.get(s) ?? 0}</span>
        </li>
      ))}
      {hasFocus ? (
        <li className="flex items-center gap-1.5 text-caption text-text-mid">
          <svg width="12" height="12" viewBox="0 0 16 16" aria-hidden="true" className="shrink-0">
            <circle cx="8" cy="8" r="6.5" fill="none" stroke={TOKENS.textHi} strokeWidth="1.5" />
          </svg>
          <span>This vehicle</span>
        </li>
      ) : null}
      {hasRoutes ? (
        <li className="flex items-center gap-1.5 text-caption text-text-mid">
          <svg width="18" height="12" viewBox="0 0 18 12" aria-hidden="true" className="shrink-0">
            <line x1="1" y1="6" x2="17" y2="6" stroke={TOKENS.accent} strokeWidth="1.5" strokeDasharray="4 3" />
          </svg>
          <span>Planned route</span>
        </li>
      ) : null}
    </>
  );
}

export interface FooterKpi {
  id: string;
  label: string;
  unit: string;
  value: number | null;
}

/** "1050", "24.2" (one decimal only when the value has a fraction), or "—". */
export const kpiText = (v: number | null): string => (v === null || !Number.isFinite(v) ? '—' : Number.isInteger(v) ? String(v) : v.toFixed(1));

export function FleetFooter({ kpis, statuses, counts, hasFocus, hasRoutes, narrow }: { kpis: readonly FooterKpi[]; statuses: readonly FleetStatus[]; counts: ReadonlyMap<FleetStatus, number>; hasFocus: boolean; hasRoutes: boolean; narrow: boolean }) {
  const [open, setOpen] = useState(false);
  const btn = useRef<HTMLButtonElement>(null);
  return (
    <div className="flex min-h-10 shrink-0 flex-wrap items-center gap-x-4 gap-y-1 border-t border-line-subtle bg-base px-3 py-1.5">
      {kpis.length ? (
        <dl className="flex flex-wrap items-baseline gap-x-4 gap-y-1">
          {kpis.map((k) => (
            <div key={k.id} className="flex items-baseline gap-1.5">
              <dt className="text-caption text-text-dim">{k.label}</dt>
              <dd className="num text-data text-text-hi">
                {kpiText(k.value)}
                <span className="text-caption text-text-mid">{` ${k.unit}`}</span>
              </dd>
            </div>
          ))}
        </dl>
      ) : null}
      {narrow ? (
        <div className="ml-auto">
          <Button ref={btn} variant="ghost" size="sm" aria-expanded={open} aria-haspopup="dialog" onClick={() => setOpen((o) => !o)}>
            Legend
          </Button>
          <Popover anchor={btn.current} open={open} onClose={() => setOpen(false)} aria-label="Fleet map legend" side="top" align="end" width={260}>
            <ul className="flex flex-col gap-1.5">
              <LegendItems statuses={statuses} counts={counts} hasFocus={hasFocus} hasRoutes={hasRoutes} />
            </ul>
          </Popover>
        </div>
      ) : (
        <ul aria-label="Legend" className="ml-auto flex flex-wrap items-center gap-x-3 gap-y-1">
          <LegendItems statuses={statuses} counts={counts} hasFocus={hasFocus} hasRoutes={hasRoutes} />
        </ul>
      )}
    </div>
  );
}
