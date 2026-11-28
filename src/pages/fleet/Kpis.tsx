import type { ReactNode } from 'react';
import { BatteryMedium, Car, Cpu, Thermometer, TriangleAlert, Wind, Zap, type LucideIcon } from 'lucide-react';
import { Card } from '@/ui/primitives/Card';
import { cx } from '@/ui/primitives/cx';
import { Icon } from '@/ui/primitives/Icon';
import { Skeleton } from '@/ui/primitives/Skeleton';
import { Stat } from '@/ui/primitives/Stat';
import { fmt, fmtBytes } from './format';

export interface KpiData {
  total: number;
  online: number;
  fleetCount: number;
  simCount: number;
  alarms: number;
  pending: number;
  stale: number;
  avgSocPct: number | null;
  socSampled: number;
  socExcluded: number;
  gridLoadPct: number | null;
  stationsOnline: number;
  stationsTotal: number;
  outage: boolean | null;
  ambientC: number | null;
  windKmh: number | null;
  edgeSavedPct: number | null;
  edgeSent: number | null;
  edgeBaseline: number | null;
  edgeResolved: number | null;
}

function Kpi({ icon, label, value, unit, sub, loading, tone }: { icon: LucideIcon; label: string; value: ReactNode; unit?: string; sub?: ReactNode; loading: boolean; tone?: 'alarm' }) {
  return (
    <Card as="div" className="flex h-full items-start gap-3 !p-3">
      <span aria-hidden="true" className={cx('inline-flex size-9 shrink-0 items-center justify-center rounded-control border', tone === 'alarm' ? 'border-state-alarm/55 bg-state-alarm-subtle text-state-alarm' : 'border-line-subtle bg-surface-2 text-text-mid')}>
        <Icon icon={icon} size={20} />
      </span>
      <div className="min-w-0 flex-1">
        <dl>
          {loading ? (
            <div className="flex flex-col-reverse">
              <dt className="mt-1 text-caption text-text-mid">{label}</dt>
              <dd>
                <Skeleton className="h-7 w-16" />
              </dd>
            </div>
          ) : (
            <Stat size="kpi" value={value} unit={unit} label={label} className={tone === 'alarm' ? '[&_dd]:text-state-alarm' : undefined} />
          )}
        </dl>
        <p className="mt-1 min-h-4 text-pretty text-caption text-text-mid">{loading ? <Skeleton className="h-3 w-28" /> : sub}</p>
      </div>
    </Card>
  );
}

/** Six key figures: the row scrolls horizontally with snap below 1280 px, a six-column grid above. */
export function KpiRow({ k, loading }: { k: KpiData; loading: boolean }) {
  return (
    <section aria-label="Fleet key figures">
      <ul className="q-scroll -mx-3 flex snap-x snap-mandatory scroll-px-3 gap-3 overflow-x-auto px-3 pb-1 xl:mx-0 xl:grid xl:grid-cols-6 xl:overflow-visible xl:px-0 xl:pb-0">
        <li className="w-52 shrink-0 snap-start xl:w-auto">
          <Kpi
            loading={loading}
            icon={Car}
            label="Vehicles online"
            value={k.online}
            unit={`/ ${k.total}`}
            sub={
              <>
                <span className="num">{k.fleetCount}</span> fleet · <span className="num">{k.simCount}</span> simulated
              </>
            }
          />
        </li>
        <li className="w-52 shrink-0 snap-start xl:w-auto">
          <Kpi
            loading={loading}
            icon={TriangleAlert}
            tone={k.alarms > 0 ? 'alarm' : undefined}
            label="Active alarms"
            value={k.alarms}
            sub={
              <>
                <span className="num">{k.pending}</span> pending · <span className="num">{k.stale}</span> stale
              </>
            }
          />
        </li>
        <li className="w-52 shrink-0 snap-start xl:w-auto">
          <Kpi
            loading={loading}
            icon={BatteryMedium}
            label="Average state of charge"
            value={fmt(k.avgSocPct, 1)}
            unit="%"
            sub={
              <>
                Across <span className="num">{k.socSampled}</span> vehicles
                {k.socExcluded > 0 ? (
                  <>
                    , <span className="num">{k.socExcluded}</span> excluded (data defect)
                  </>
                ) : null}
              </>
            }
          />
        </li>
        <li className="w-52 shrink-0 snap-start xl:w-auto">
          <Kpi
            loading={loading}
            icon={Zap}
            label="Grid load"
            value={fmt(k.gridLoadPct)}
            unit="%"
            sub={
              <>
                <span className="num">{k.stationsOnline}</span> of <span className="num">{k.stationsTotal}</span> stations online
                {k.outage ? (
                  <span className="ml-1 inline-flex items-center gap-1 font-medium text-state-alarm">
                    <Icon icon={TriangleAlert} className="size-3" />
                    Outage
                  </span>
                ) : k.outage === false ? (
                  ' · no outage'
                ) : null}
              </>
            }
          />
        </li>
        <li className="w-52 shrink-0 snap-start xl:w-auto">
          <Kpi
            loading={loading}
            icon={Thermometer}
            label="Ambient temperature"
            value={fmt(k.ambientC, 1)}
            unit="°C"
            sub={
              k.windKmh === null ? undefined : (
                <span className="inline-flex items-center gap-1">
                  <Icon icon={Wind} className="size-3" />
                  Wind <span className="num">{fmt(k.windKmh, 1)}</span> km/h
                </span>
              )
            }
          />
        </li>
        <li className="w-52 shrink-0 snap-start xl:w-auto">
          <Kpi
            loading={loading}
            icon={Cpu}
            label="Edge data saved"
            value={fmt(k.edgeSavedPct, 1)}
            unit="%"
            sub={
              k.edgeBaseline === null ? undefined : (
                <>
                  {fmtBytes(k.edgeSent)} sent of {fmtBytes(k.edgeBaseline)}
                </>
              )
            }
          />
        </li>
      </ul>
    </section>
  );
}
