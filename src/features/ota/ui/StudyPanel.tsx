import { useMemo } from 'react';
import type { TwinStudy } from '@/story/contracts';
import type { StoryHandle } from '@/story/storySim';
import { DataTable, type Column } from '@/ui/primitives';
import { TOKENS } from '@/ui/tokens';
import { fmtNum } from '../format';
import { linear, niceMax } from './geometry';
import { useReached, type OtaModel } from './useOta';
import { CONTROL_COLOR, GRID_COLOR, SURFACE } from './vocab';

type Metric = TwinStudy['metrics'][number];
type Point = readonly [number, number, number];

const AXIS: Readonly<Record<string, string>> = { 'cold-limit': 'Cell temperature, °C', 'lv-traffic': 'Minutes in slow traffic' };
const M = { top: 8, right: 8, bottom: 18, left: 30 } as const;
const H = 120;

function verdict(m: Metric): { glyph: string; color: string; word: string } {
  const delta = m.after - m.before;
  if (Math.abs(delta) < 1e-9) return { glyph: '○', color: TOKENS.textDim, word: 'Same' };
  const better = m.better === 'lower' ? delta < 0 : delta > 0;
  return better ? { glyph: '●', color: TOKENS.state.NORMAL, word: 'Better' } : { glyph: '◐', color: TOKENS.state.PENDING, word: 'Worse' };
}

const dp = (v: number): number => (Number.isInteger(v) ? 0 : 1);

function SeriesChart({ series, width }: { series: NonNullable<TwinStudy['series']>[number]; width: number }) {
  const pts = series.points as readonly Point[];
  const geo = useMemo(() => {
    const xs = pts.map((p) => p[0]);
    const x0 = Math.min(...xs);
    const x1 = Math.max(...xs);
    const yMax = niceMax(1.1 * Math.max(...pts.flatMap((p) => [p[1], p[2]])));
    const x = linear(x0, x1, M.left, width - M.right);
    const y = linear(0, yMax, H - M.bottom, M.top);
    const line = (k: 1 | 2) => pts.map((p, i) => `${i ? 'L' : 'M'}${Math.round(x(p[0]) * 2) / 2} ${Math.round(y(p[k]) * 2) / 2}`).join('');
    return { x, y, yMax, before: line(1), after: line(2) };
  }, [pts, width]);
  const ticks = [0, Math.floor((pts.length - 1) / 2), pts.length - 1].filter((v, i, a) => a.indexOf(v) === i);
  const axis = AXIS[series.id];
  const columns: Column<Point>[] = [
    { key: 'x', header: axis ?? 'x', numeric: true, cell: (p) => fmtNum(p[0], dp(p[0])) },
    { key: 'before', header: 'Before', numeric: true, cell: (p) => fmtNum(p[1], dp(p[1])) },
    { key: 'after', header: 'After', numeric: true, cell: (p) => fmtNum(p[2], dp(p[2])) },
  ];
  return (
    <div className="flex flex-col gap-2">
      <p className="text-caption text-text-mid">{`${series.label} (${series.unit})`}</p>
      <ul role="list" className="m-0 flex list-none gap-4 p-0 text-caption text-text-mid">
        <li className="flex items-center gap-2">
          <svg aria-hidden="true" width={16} height={2}>
            <line x1={0} x2={16} y1={1} y2={1} stroke={CONTROL_COLOR} strokeWidth={2} />
          </svg>
          Before
        </li>
        <li className="flex items-center gap-2">
          <svg aria-hidden="true" width={16} height={2}>
            <line x1={0} x2={16} y1={1} y2={1} stroke={TOKENS.seriesA} strokeWidth={2} />
          </svg>
          After
        </li>
      </ul>
      <svg className="q-ota-chart block" width={width} height={H} role="img" aria-label={`${series.label}: before and after`}>
        {[0, geo.yMax / 2, geo.yMax].map((v) => (
          <g key={v}>
            <line x1={M.left} x2={width - M.right} y1={geo.y(v)} y2={geo.y(v)} stroke={GRID_COLOR} strokeWidth={1} />
            <text x={M.left - 4} y={geo.y(v) + 3} textAnchor="end">
              {fmtNum(v, geo.yMax < 10 ? 1 : 0)}
            </text>
          </g>
        ))}
        {ticks.map((i, k) => (
          <text key={i} x={geo.x(pts[i]![0])} y={H - 4} textAnchor={k === 0 ? 'start' : i === pts.length - 1 ? 'end' : 'middle'}>
            {fmtNum(pts[i]![0], dp(pts[i]![0]))}
          </text>
        ))}
        <path d={geo.before} fill="none" stroke={CONTROL_COLOR} strokeWidth={1.5} />
        <path d={geo.after} fill="none" stroke={TOKENS.seriesA} strokeWidth={2} />
        {pts.map((p) => (
          <g key={p[0]}>
            <circle cx={geo.x(p[0])} cy={geo.y(p[1])} r={3} fill={CONTROL_COLOR} stroke={SURFACE} strokeWidth={1}>
              <title>{`${fmtNum(p[0], dp(p[0]))}: before ${fmtNum(p[1], dp(p[1]))}, after ${fmtNum(p[2], dp(p[2]))}`}</title>
            </circle>
            <circle cx={geo.x(p[0])} cy={geo.y(p[2])} r={3} fill={TOKENS.seriesA} stroke={SURFACE} strokeWidth={1}>
              <title>{`${fmtNum(p[0], dp(p[0]))}: before ${fmtNum(p[1], dp(p[1]))}, after ${fmtNum(p[2], dp(p[2]))}`}</title>
            </circle>
          </g>
        ))}
      </svg>
      {axis ? <p className="text-caption text-text-dim">{axis}</p> : null}
      <details>
        <summary className="cursor-pointer rounded-control text-caption text-text-mid hover:text-text-hi">Show the values</summary>
        <div className="mt-2">
          <DataTable caption={`${series.label}: values`} columns={columns} rows={pts} rowKey={(p) => String(p[0])} />
        </div>
      </details>
    </div>
  );
}

export function StudyPanel({ story, model, width }: { story: StoryHandle; model: OtaModel; width: number }) {
  const study = story.timeline.payload.study;
  const { plan } = model;
  const beforeShown = useReached(plan.studyBeforeAtS);
  const afterShown = useReached(plan.studyAtS);
  if (!study) return null;
  if (!beforeShown) return <p className="text-body text-text-mid">Waiting for the twin run.</p>;

  const columns: Column<Metric>[] = [
    {
      key: 'metric',
      header: 'Metric',
      cell: (m) => (
        <span className="block">
          <span className="block text-body-sm text-text-hi">{m.label}</span>
          <span className="block text-caption text-text-dim">{m.unit}</span>
        </span>
      ),
    },
    { key: 'before', header: 'Before', numeric: true, cell: (m) => fmtNum(m.before, dp(m.before)) },
    { key: 'after', header: 'After', numeric: true, cell: (m) => (afterShown ? fmtNum(m.after, dp(m.after)) : 'Running…') },
    {
      key: 'result',
      header: 'Result',
      cell: (m) => {
        if (!afterShown) return <span aria-label="not available yet">—</span>;
        const v = verdict(m);
        return (
          <span className="inline-flex items-center gap-1.5 text-body-sm text-text-hi">
            <span aria-hidden="true" style={{ color: v.color }}>
              {v.glyph}
            </span>
            {v.word}
          </span>
        );
      },
    },
  ];
  const first = study.series?.[0];
  return (
    <div className="flex flex-col gap-3">
      <p className="text-body-sm text-text-mid">{study.title}</p>
      <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1.5">
        {study.context.map((c) => (
          <div key={c.label} className="contents">
            <dt className="text-caption text-text-dim">{c.label}</dt>
            <dd className="num min-w-0 break-words text-data-sm text-text-hi">{c.value}</dd>
          </div>
        ))}
      </dl>
      {plan.studyLabels ? <p className="text-caption text-text-dim">{`Before: ${plan.studyLabels.before} · After: ${plan.studyLabels.after}`}</p> : null}
      <DataTable caption={study.title} columns={columns} rows={study.metrics} rowKey={(m) => m.id} />
      {first && afterShown ? <SeriesChart series={first} width={Math.max(120, Math.floor(width))} /> : null}
    </div>
  );
}
