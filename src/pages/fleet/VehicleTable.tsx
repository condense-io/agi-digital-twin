import { useMemo, useState } from 'react';
import { Link } from '@tanstack/react-router';
import { Box, SearchX, X } from 'lucide-react';
import type { Health } from '@/core/contracts';
import { HEALTH_RANK } from '@/ui/health';
import { Button, buttonClass } from '@/ui/primitives/Button';
import { CountBadge, StateChip } from '@/ui/primitives/Chip';
import { cx } from '@/ui/primitives/cx';
import { DataTable, type Column } from '@/ui/primitives/DataTable';
import { EmptyState } from '@/ui/primitives/EmptyState';
import { Icon } from '@/ui/primitives/Icon';
import { SearchField } from '@/ui/primitives/SearchField';
import { Skeleton } from '@/ui/primitives/Skeleton';
import { Tabs, tabPanelProps } from '@/ui/primitives/Tabs';
import { Tooltip } from '@/ui/primitives/Tooltip';
import { fmt } from './format';

export interface VehicleRow {
  id: string;
  speedKmh: number | null;
  socPct: number | null;
  battTempC: number | null;
  health: Health;
  /** The SOC value is a known producer defect (0 % while driving). */
  socSuspect: boolean;
}

type Filter = 'ALL' | 'ALARM' | 'PENDING' | 'STALE' | 'NORMAL';
const FILTERS: { key: Filter; label: string }[] = [
  { key: 'ALL', label: 'All' },
  { key: 'ALARM', label: 'Alarm' },
  { key: 'PENDING', label: 'Pending' },
  { key: 'STALE', label: 'Stale' },
  { key: 'NORMAL', label: 'Normal' },
];

type Source = 'fleet' | 'sims';

const num = (a: number | null, b: number | null) => (a === null ? (b === null ? 0 : -1) : b === null ? 1 : a - b);

const columns = (onSelect: (id: string) => void): Column<VehicleRow>[] => [
  {
    key: 'id',
    header: 'Vehicle',
    compare: (a, b) => a.id.localeCompare(b.id),
    cell: (r) => (
      <button
        type="button"
        data-vehicle={r.id}
        onClick={(e) => {
          e.stopPropagation();
          onSelect(r.id);
        }}
        className="num -mx-1 rounded-control px-1 py-0.5 text-data-sm text-text-hi hover:text-accent"
      >
        {r.id}
      </button>
    ),
  },
  { key: 'speed', header: 'Speed', unit: 'km/h', numeric: true, compare: (a, b) => num(a.speedKmh, b.speedKmh), cell: (r) => fmt(r.speedKmh) },
  {
    key: 'soc',
    header: 'SOC',
    unit: '%',
    numeric: true,
    compare: (a, b) => num(a.socPct, b.socPct),
    cell: (r) => (
      <>
        {fmt(r.socPct, 1)}
        {r.socSuspect && (
          <span role="img" aria-label="implausible: reported 0 % while driving (producer data defect)" className="ml-0.5 text-state-pending">
            ⚑
          </span>
        )}
      </>
    ),
  },
  { key: 'batt', header: 'Battery', unit: '°C', numeric: true, compare: (a, b) => num(a.battTempC, b.battTempC), cell: (r) => fmt(r.battTempC, 1) },
  { key: 'health', header: 'Health', compare: (a, b) => HEALTH_RANK[a.health] - HEALTH_RANK[b.health], cell: (r) => <StateChip state={r.health} /> },
  {
    key: 'open',
    header: 'Open in Digital Twin',
    srOnlyHeader: true,
    className: 'w-9 !px-0.5',
    cell: (r) => (
      <Tooltip content="Open in Digital Twin" side="top">
        <Link to="/twin" search={{ live: r.id }} aria-label={`Open ${r.id} in Digital Twin`} onClick={(e) => e.stopPropagation()} className={buttonClass('ghost', 'sm', 'size-7 !px-0')}>
          <Icon icon={Box} />
        </Link>
      </Tooltip>
    ),
  },
];

/** The vehicle list card: Fleet / Simulated tabs, search, health filter chips and a sortable table. */
export function VehicleCard({
  id,
  fleetRows,
  simRows,
  selected,
  onSelect,
  loading,
  onlyIds,
  onClearOnly,
}: {
  /** Section anchor (the collapsed rail jumps to it). */
  id: string;
  fleetRows: readonly VehicleRow[];
  simRows: readonly VehicleRow[];
  selected: string | null;
  onSelect: (id: string) => void;
  loading?: boolean;
  /** Show only these vehicles (the map's "flagged" chip); a chip with a clear button explains it. */
  onlyIds?: ReadonlySet<string> | null;
  onClearOnly?: () => void;
}) {
  const [source, setSource] = useState<Source>('fleet');
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState<Filter>('ALL');

  const rows = source === 'fleet' ? fleetRows : simRows;
  const counts = useMemo(() => {
    const c: Record<Filter, number> = { ALL: rows.length, ALARM: 0, PENDING: 0, STALE: 0, NORMAL: 0 };
    for (const r of rows) if (r.health in c) c[r.health as Filter]++;
    return c;
  }, [rows]);
  const shown = useMemo(() => {
    const q = query.trim().toUpperCase();
    return rows.filter((r) => (!onlyIds || onlyIds.has(r.id)) && (filter === 'ALL' || r.health === filter) && (!q || r.id.toUpperCase().includes(q))).sort((a, b) => a.id.localeCompare(b.id));
  }, [rows, query, filter, onlyIds]);
  const cols = useMemo(() => columns(onSelect), [onSelect]);
  const filtered = query.trim() !== '' || filter !== 'ALL' || !!onlyIds;

  return (
    <section id={id} aria-labelledby={`${id}-h`} className="rounded-surface border border-line-subtle bg-surface-1">
      <div className="flex items-center justify-between gap-2 px-4 pt-3">
        <h2 id={`${id}-h`} tabIndex={-1} className="text-title-sm text-text-hi outline-none">
          Vehicles
        </h2>
        <span className="num text-data-sm text-text-mid" aria-label={`${shown.length} of ${rows.length} shown`}>
          {shown.length} / {rows.length}
        </span>
      </div>
      <Tabs
        label="Vehicle source"
        idBase="fleet-veh"
        value={source}
        onChange={setSource}
        className="mt-1 px-2"
        tabs={[
          { key: 'fleet', label: 'Fleet', badge: <CountBadge count={fleetRows.length} /> },
          { key: 'sims', label: 'Simulated', badge: <CountBadge count={simRows.length} /> },
        ]}
      />
      <div {...tabPanelProps('fleet-veh', source)} className="outline-offset-[-2px]">
        <div className="flex flex-col gap-2 p-3">
          <SearchField label="Search vehicles by id" placeholder="Search by vehicle id" value={query} onChange={(v) => setQuery(v.slice(0, 16))} />
          <div role="group" aria-label="Filter by health" className="flex flex-wrap gap-1.5">
            {FILTERS.map((f) => (
              <button
                key={f.key}
                type="button"
                aria-pressed={filter === f.key}
                onClick={() => setFilter(f.key)}
                className={cx(
                  'inline-flex h-7 items-center gap-1.5 rounded-control border px-2.5 text-caption font-medium transition-colors duration-(--dur-fast)',
                  filter === f.key ? 'border-accent-line bg-surface-3 text-text-hi' : 'border-line-subtle bg-surface-2 text-text-mid hover:text-text-hi',
                )}
              >
                {f.label}
                <span className="num text-data-xs text-text-hi">{counts[f.key]}</span>
              </button>
            ))}
          </div>
          {onlyIds && (
            <button type="button" onClick={onClearOnly} className="inline-flex h-7 items-center gap-1.5 self-start rounded-control border border-state-pending/55 bg-state-pending-subtle px-2.5 text-caption font-medium text-text-hi hover:bg-surface-3">
              Flagged vehicles only
              <Icon icon={X} className="size-3" />
              <span className="sr-only">Clear</span>
            </button>
          )}
          {source === 'sims' && <p className="text-caption text-text-mid">Simulated vehicles (SIM-*) have no GPS position, so they never appear on the map.</p>}
        </div>
        {loading ? (
          <div className="flex flex-col gap-2 px-3 pb-4" aria-busy="true" aria-label="Loading vehicles">
            {Array.from({ length: 5 }, (_, i) => (
              <Skeleton key={i} className="h-9 w-full" />
            ))}
          </div>
        ) : (
          <div className="overflow-x-auto">
            <DataTable
              caption={`${source === 'fleet' ? 'Fleet' : 'Simulated'} vehicles. Column headers sort the list; the vehicle button opens its details.`}
              columns={cols}
              rows={shown}
              rowKey={(r) => r.id}
              selectedKey={selected}
              onRowClick={(r) => onSelect(r.id)}
              defaultSort={{ key: 'health', dir: 'desc' }}
              empty={
                <EmptyState
                  icon={<Icon icon={SearchX} size={20} />}
                  title={filtered ? 'No vehicles match' : 'No vehicles yet'}
                  action={
                    filtered ? (
                      <Button
                        size="sm"
                        onClick={() => {
                          setQuery('');
                          setFilter('ALL');
                          onClearOnly?.();
                        }}
                      >
                        Clear search and filters
                      </Button>
                    ) : undefined
                  }
                >
                  {filtered ? 'Try a different vehicle id or health filter.' : 'Vehicles appear here as soon as the fleet feed reports them.'}
                </EmptyState>
              }
            />
          </div>
        )}
      </div>
    </section>
  );
}
