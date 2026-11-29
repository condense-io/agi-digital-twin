import { useEffect, useMemo, useRef, useState, type KeyboardEvent, type PointerEvent } from 'react';
import { readStored, writeStored } from '@/ui/panels';
import { cx, DataTable, type Column } from '@/ui/primitives';
import { fmtCount, fmtNum } from '../format';
import { evaluateGuards, guardValue, type GuardState } from '../model';
import { GuardChart } from './GuardChart';
import type { OtaModel } from './useOta';
import { useFrameCount } from './useOta';
import { CONTROL_COLOR, LIMIT_COLOR } from './vocab';

const MIN_H = 72;
const MAX_H = 200;
const DEFAULT_H = 96;
const clampH = (h: number): number => Math.max(MIN_H, Math.min(MAX_H, Math.round(h)));

interface Cell { value: number; state: GuardState | 'control' }
interface Row { id: string; label: string; color: string; cells: Record<string, Cell | null> }

function LineKey({ color, dashed, w = 16 }: { color: string; dashed?: boolean; w?: number }) {
  return (
    <svg aria-hidden="true" width={w} height={2} className="inline-block shrink-0">
      <line x1={0} x2={w} y1={1} y2={1} stroke={color} strokeWidth={2} strokeDasharray={dashed ? '4 3' : undefined} />
    </svg>
  );
}

function ResizeHandle({ value, onChange }: { value: number; onChange: (h: number) => void }) {
  const ref = useRef<HTMLDivElement>(null);
  const drag = useRef<{ y: number; h: number; raf: number; last: number } | null>(null);

  const finish = () => {
    const d = drag.current;
    if (!d) return;
    cancelAnimationFrame(d.raf);
    drag.current = null;
    if (ref.current) delete ref.current.dataset.dragging;
    delete document.body.dataset.qResizing;
    onChange(d.last);
    writeStored('twin.ota.chartH', d.last);
  };
  const finishRef = useRef(finish);
  finishRef.current = finish;
  useEffect(
    () => () => {
      const d = drag.current;
      if (d) cancelAnimationFrame(d.raf);
      drag.current = null;
      delete document.body.dataset.qResizing;
    },
    [],
  );

  const down = (e: PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    drag.current = { y: e.clientY, h: value, raf: 0, last: value };
    e.currentTarget.dataset.dragging = 'true';
    document.body.dataset.qResizing = 'row';
  };
  const move = (e: PointerEvent<HTMLDivElement>) => {
    const d = drag.current;
    if (!d) return;
    const next = clampH(d.h + e.clientY - d.y);
    cancelAnimationFrame(d.raf);
    d.raf = requestAnimationFrame(() => {
      d.last = next;
      onChange(next);
    });
    d.last = next;
  };
  const key = (e: KeyboardEvent<HTMLDivElement>) => {
    const step = e.shiftKey ? 32 : 8;
    let next: number | null = null;
    if (e.key === 'ArrowDown') next = value + step;
    else if (e.key === 'ArrowUp') next = value - step;
    else if (e.key === 'Home') next = MIN_H;
    else if (e.key === 'End') next = MAX_H;
    else if (e.key === 'Enter') next = DEFAULT_H;
    if (next === null) return;
    e.preventDefault();
    e.stopPropagation();
    const h = clampH(next);
    onChange(h);
    writeStored('twin.ota.chartH', h);
  };
  const reset = () => {
    onChange(DEFAULT_H);
    writeStored('twin.ota.chartH', DEFAULT_H);
  };

  return (
    <div className="relative h-3">
      <div
        ref={ref}
        role="separator"
        aria-orientation="horizontal"
        tabIndex={0}
        aria-label="Resize guard charts"
        aria-valuemin={MIN_H}
        aria-valuemax={MAX_H}
        aria-valuenow={value}
        className="q-handle q-ota-handle"
        onPointerDown={down}
        onPointerMove={move}
        onPointerUp={() => finishRef.current()}
        onPointerCancel={() => finishRef.current()}
        onKeyDown={key}
        onDoubleClick={reset}
      />
    </div>
  );
}

export function GuardCharts({ model, width, columns }: { model: OtaModel; width: number; columns: 1 | 2 }) {
  const { rollout, drawn, floor } = model;
  const n = useFrameCount(model.times);
  const [h, setH] = useState<number>(() => {
    const v = readStored('twin.ota.chartH');
    return typeof v === 'number' && Number.isFinite(v) && v >= MIN_H && v <= MAX_H ? v : DEFAULT_H;
  });
  const chartW = Math.max(120, Math.floor((width - (columns - 1) * 16) / columns));

  const rows = useMemo<Row[]>(() => {
    const frame = rollout.series[n - 1];
    if (!frame) return [];
    const checks = evaluateGuards(frame, rollout.guards, floor);
    const out: Row[] = [];
    for (const d of drawn) {
      if (!frame.cohorts[d.key]) continue;
      const cells: Record<string, Cell | null> = {};
      for (const g of rollout.guards) {
        const c = checks.find((x) => x.cohort === d.key && x.guardId === g.id);
        cells[g.id] = c ? { value: c.value, state: c.state } : null;
      }
      out.push({ id: d.key, label: d.label, color: d.color, cells });
    }
    const ctl: Record<string, Cell | null> = {};
    for (const g of rollout.guards) ctl[g.id] = g.metric === 'regenLossPer10k' || g.metric === 'falseWarnPer10k' ? { value: guardValue(frame.control, g.metric), state: 'control' } : null;
    out.push({ id: 'control', label: 'Control', color: CONTROL_COLOR, cells: ctl });
    return out;
  }, [rollout, drawn, floor, n]);

  const columnsDef: Column<Row>[] = [
    {
      key: 'cohort',
      header: 'Cohort',
      cell: (r) => (
        <span className="flex items-center gap-2 text-body-sm text-text-hi">
          <LineKey color={r.color} w={12} />
          {r.label}
        </span>
      ),
    },
    ...rollout.guards.map<Column<Row>>((g, i) => ({
      key: g.id,
      header: ['Regen loss', 'Warnings', 'Failures'][i] ?? g.label,
      numeric: true,
      cell: (r) => {
        const c = r.cells[g.id];
        if (!c) return <span aria-label={r.id === 'control' ? 'not applicable' : 'collecting data'}>—</span>;
        if (c.state === 'collecting') return <span aria-label="collecting data">—</span>;
        if (c.state === 'breached')
          return (
            <span aria-label={`${fmtNum(c.value, 1)}, breached`}>
              <span aria-hidden="true" style={{ color: LIMIT_COLOR }}>
                ▲{' '}
              </span>
              {fmtNum(c.value, 1)}
            </span>
          );
        return <>{fmtNum(c.value, 1)}</>;
      },
    })),
  ];

  return (
    <div className="flex flex-col gap-3">
      <p className="text-caption text-text-mid">Each updated cohort against the control group. A value above its limit halts the rollout.</p>
      <ul role="list" className="m-0 flex list-none flex-wrap gap-x-4 gap-y-1 p-0">
        {drawn.map((d) => (
          <li key={d.key} className="flex items-center gap-2 text-caption text-text-mid">
            <LineKey color={d.color} />
            {d.label}
          </li>
        ))}
        <li className="flex items-center gap-2 text-caption text-text-mid">
          <LineKey color={CONTROL_COLOR} />
          Control
        </li>
        <li className="flex items-center gap-2 text-caption text-text-mid">
          <LineKey color={LIMIT_COLOR} dashed />
          Limit
        </li>
      </ul>
      <div className={cx('grid gap-4', columns === 2 && 'grid-cols-2')}>
        {rollout.guards.map((g) => (
          <GuardChart key={g.id} guard={g} model={model} frameCount={n} width={chartW} height={h} />
        ))}
      </div>
      <ResizeHandle value={h} onChange={setH} />
      <DataTable caption="Guard values now (synthetic)" columns={columnsDef} rows={rows} rowKey={(r) => r.id} />
      <p className="text-caption text-text-dim">{`Regen loss and warnings per ${fmtCount(10000)} vehicles; failures per ${fmtCount(10000)} installs.`}</p>
    </div>
  );
}
