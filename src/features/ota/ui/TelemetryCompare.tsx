import { DataTable, type Column } from '@/ui/primitives';
import { fmtNum, fmtSigned } from '../format';
import type { TelemetryRow } from '../model';
import { useReached, type OtaModel } from './useOta';

const COLUMNS: Column<TelemetryRow>[] = [
  {
    key: 'metric',
    header: 'Metric',
    cell: (r) => (
      <span className="block">
        <span className="block text-body-sm text-text-hi">{r.label}</span>
        <span className="block text-caption text-text-dim">{`${r.source} · ${r.unit}`}</span>
      </span>
    ),
  },
  { key: 'canary', header: 'Canary', numeric: true, cell: (r) => fmtNum(r.canary) },
  { key: 'control', header: 'Control', numeric: true, cell: (r) => fmtNum(r.control) },
  { key: 'change', header: 'Change', numeric: true, cell: (r) => fmtSigned(r.canary - r.control) },
];

export function TelemetryCompare({ model }: { model: OtaModel }) {
  const tel = model.plan.telemetry;
  const reached = useReached(tel?.atS);
  if (!tel) return null;
  if (!reached) return <p className="text-body text-text-mid">Waiting for the canary’s first post-update reports.</p>;
  return (
    <div className="flex flex-col gap-3">
      <p className="text-caption text-text-mid">{`Canary against ${tel.controlLabel} (synthetic).`}</p>
      <DataTable caption="Post-update telemetry, canary against control" columns={COLUMNS} rows={tel.rows} rowKey={(r) => r.id} />
    </div>
  );
}
