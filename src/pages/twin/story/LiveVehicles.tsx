/** Live vehicles from the fleet feed (polled only while the list is open), each opening the twin on it. Moved from LeftRail. */
import { useMemo } from 'react';
import { Link } from '@tanstack/react-router';
import type { Health } from '@/core/contracts';
import { summarizeDiagnostics } from '@/core/live/diagnostics';
import { VSS } from '@/core/live/vss';
import { fleetDiagnostics, SampleHistory } from '@/data/live/history';
import { useFleet } from '@/data/live/hooks';
import { cx } from '@/ui/primitives/cx';
import { HEALTH_RANK } from '@/ui/health';
import { StateIcon } from '@/ui/StateIcon';
import { fmt } from '../format';
import { HEALTH_WORD } from '../names';

export function LiveVehicles({ current }: { current: string | null }) {
  const fleet = useFleet();
  const history = useMemo(() => new SampleHistory(24), []);
  const rows = useMemo(() => {
    const d = fleet.data;
    if (!d) return [];
    history.ingestFleet(d);
    const diag = fleetDiagnostics(d, history, fleet.serverNow());
    return d.vehicles
      .map((v) => ({
        id: v.id,
        sim: v.sim,
        speed: v.vss[VSS.speed] ?? null,
        ageS: Math.max(0, fleet.serverNow() - v.ts),
        health: summarizeDiagnostics(diag.get(v.id)?.rows ?? []).worst as Health,
      }))
      .sort((a, b) => Number(a.sim) - Number(b.sim) || HEALTH_RANK[b.health] - HEALTH_RANK[a.health] || a.id.localeCompare(b.id));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fleet.data, history]);
  if (!fleet.data)
    return (
      <p className="px-4 pb-2 text-body-sm text-text-mid" aria-busy={fleet.status === 'loading'}>
        {fleet.status === 'error' ? `Live fleet unavailable: ${fleet.error ?? 'request failed'}.` : 'Loading live vehicles…'}
      </p>
    );
  if (!rows.length) return <p className="px-4 pb-2 text-body-sm text-text-mid">No live vehicles are reporting.</p>;
  return (
    <ul className="flex flex-col gap-0.5 px-2 pb-2" aria-label="Live vehicles">
      {rows.map((r) => {
        const on = r.id === current;
        return (
          <li key={r.id}>
            <Link
              to="/twin"
              search={{ live: r.id }}
              aria-current={on ? 'page' : undefined}
              className={cx(
                'flex items-center gap-2 rounded-control px-2 py-1.5 text-body-sm transition-colors duration-(--dur-fast)',
                on ? 'bg-surface-3 text-text-hi ring-1 ring-inset ring-accent-line' : 'text-text-mid hover:bg-surface-2 hover:text-text-hi',
              )}
            >
              <StateIcon health={r.health} size={11} title={HEALTH_WORD[r.health]} />
              <span className="num text-data-sm text-text-hi">{r.id}</span>
              {r.sim && <span className="text-caption text-text-dim">simulated</span>}
              <span className="num ml-auto whitespace-nowrap text-data-sm">{r.speed === null ? '—' : `${fmt(r.speed, 0)} km/h`}</span>
              <span className={cx('num w-12 text-right text-data-sm', r.ageS > 30 ? 'text-state-stale' : 'text-text-dim')}>{fmt(r.ageS, 0)}&nbsp;s</span>
            </Link>
          </li>
        );
      })}
    </ul>
  );
}
