import { BatteryWarning } from 'lucide-react';
import { useId } from 'react';
import { LV_FORECAST, lvTrend, PA } from '@/features/notification/constants';
import type { StoryHandle } from '@/story/storySim';
import { Card, Chip, Icon } from '@/ui/primitives';
import { TOKENS } from '@/ui/tokens';
import { eventByKey, FORECAST_WORD, forecastStatus } from './model';

const NBSP = ' ';
const V = (v: number): string => `${v.toFixed(2)}${NBSP}V`;
const LABEL = 'Resting voltage fell from 12.68 V to 12.24 V in 30 days while the batch median stayed near 12.6 V. The forecast reaches the 12.0 V wake-up limit in 6 to 10 days.';

const x = (d: number): number => 4 + ((d + 30) / 42) * 312;
const y = (v: number): number => 4 + ((12.8 - v) / 0.9) * 88;
const points = (list: readonly { day: number; v: number }[]): string => list.map((p) => `${x(p.day).toFixed(1)},${y(p.v).toFixed(1)}`).join(' ');

function ForecastChart() {
  const trend = lvTrend();
  const vehicle = points(trend.map((p) => ({ day: p.day, v: p.vehicle })));
  const batch = points(trend.map((p) => ({ day: p.day, v: p.batch })));
  const projection = points([{ day: 0, v: LV_FORECAST.restNowV }, { day: 8, v: LV_FORECAST.limitV }]);
  return (
    <div>
      <svg viewBox="0 0 320 96" preserveAspectRatio="none" role="img" aria-label={LABEL} className="block h-24 w-full">
        <rect x={x(6)} y={0} width={x(10) - x(6)} height={96} fill={TOKENS.stateSubtle.PENDING} />
        <line x1={x(-30)} x2={x(12)} y1={y(LV_FORECAST.limitV)} y2={y(LV_FORECAST.limitV)} stroke={TOKENS.state.PENDING} strokeDasharray="4 3" vectorEffect="non-scaling-stroke" />
        <polyline points={batch} fill="none" stroke={TOKENS.model} strokeWidth={1} vectorEffect="non-scaling-stroke" />
        <polyline points={vehicle} fill="none" stroke={TOKENS.measured} strokeWidth={1.5} vectorEffect="non-scaling-stroke" />
        <polyline points={projection} fill="none" stroke={TOKENS.measured} strokeDasharray="4 3" vectorEffect="non-scaling-stroke" />
      </svg>
      <p className="mt-1.5 text-caption text-text-dim">Resting voltage over the last 30 days and the forecast. Synthetic data.</p>
      <ul className="mt-1.5 flex flex-wrap gap-x-3 text-caption text-text-mid">
        {[
          ['This vehicle', TOKENS.measured],
          ['Batch median', TOKENS.model],
          [`${LV_FORECAST.limitV.toFixed(1)}${NBSP}V wake-up limit`, TOKENS.state.PENDING],
          ['Forecast window', TOKENS.stateSubtle.PENDING],
        ].map(([label, colour]) => (
          <li key={label} className="inline-flex items-center gap-1.5">
            <span aria-hidden="true" className="h-0.5 w-3" style={{ background: colour }} />
            {label}
          </li>
        ))}
      </ul>
    </div>
  );
}

/** The proactive story's battery forecast: the 30-day trend, the batch comparison, the prediction and the booking. */
export function ForecastCard({ story, t }: { story: StoryHandle; t: number }) {
  const id = useId();
  const { timeline } = story;
  const status = forecastStatus(timeline, t);
  const reached = (key: string): boolean => {
    const e = eventByKey(timeline, key);
    return !!e && t >= e.t - 1e-6;
  };
  const F = LV_FORECAST;
  const booking = reached(PA.accept)
    ? `${20}${NBSP}min visit in ${F.visitInDays} days, confirmed by the owner.`
    : reached(PA.stock)
      ? `${20}${NBSP}min visit in ${F.visitInDays} days, battery reserved. Waiting for the owner.`
      : 'Not proposed yet';
  const rows: [string, string][] = [
    ['Resting voltage', `${V(F.restNowV)} (end of line ${V(F.restEolV)})`],
    ['Wake-up dip', `${V(F.dipNowV)} (end of line ${V(F.dipEolV)})`],
    ['Internal resistance', `+${F.resistanceRisePct}${NBSP}% since end of line`],
    ['Forecast', reached(PA.predict) ? `Failure to wake in ${F.predictLoDays}–${F.predictHiDays} days, ${F.confidencePct}${NBSP}% confidence` : 'Not predicted yet'],
    ['Fleet trend', reached(PA.fleet) ? `${F.atRisk} of ${F.batchSize} vehicles in batch ${F.batch}` : 'Being analysed'],
    ['Booking', booking],
  ];
  return (
    <Card as="article" aria-labelledby={id} className="flex flex-col gap-3">
      <div className="flex items-start gap-2">
        <span className="mt-0.5 text-text-mid"><Icon icon={BatteryWarning} /></span>
        <h4 id={id} className="min-w-0 flex-1 text-title-sm text-text-hi">12 V battery forecast</h4>
        <Chip>{FORECAST_WORD[status]}</Chip>
      </div>
      {reached(PA.history) ? <ForecastChart /> : <p className="text-body-sm text-text-mid">The 30-day trend appears once the cloud has the 12 V summary.</p>}
      <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-1.5 text-body-sm">
        {rows.map(([k, v]) => (
          <div key={k} className="contents">
            <dt className="text-caption text-text-dim">{k}</dt>
            <dd className="num text-text-hi">{v}</dd>
          </div>
        ))}
      </dl>
    </Card>
  );
}
