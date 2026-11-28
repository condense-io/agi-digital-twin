import { VEHICLE_ID_RE } from '@/core/live/vss';
import type { LiveEvent } from '@/data/live/types';
import { Section } from '@/ui/panels';
import { fmt, fmtAge, fmtClock } from './format';

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => typeof v === 'object' && v !== null && !Array.isArray(v);
const MAX_PREVIEW = 1500;

/** One line describing an event: known kinds get a tailored summary, anything else a generic one. */
export function describeEvent(e: LiveEvent): string {
  const p = e.payload;
  if (e.kind === 'feeds' && isObj(p)) {
    const grid = isObj(p.grid) ? p.grid : {};
    const weather = isObj(p.weather) ? p.weather : {};
    const parts: string[] = [];
    if (typeof grid.load === 'number') parts.push(`grid load ${fmt(grid.load <= 1.5 ? grid.load * 100 : grid.load)} %`);
    if (typeof grid.outage === 'boolean') parts.push(grid.outage ? 'OUTAGE' : 'no outage');
    if (typeof weather.ambient_c === 'number') parts.push(`ambient ${fmt(weather.ambient_c, 1)} °C`);
    if (parts.length) return `Fleet feeds: ${parts.join(' · ')}`;
  }
  // generic: the first few scalar fields, whatever the kind
  if (isObj(p)) {
    const scalars = Object.entries(p)
      .filter(([, v]) => v === null || ['string', 'number', 'boolean'].includes(typeof v))
      .slice(0, 5)
      .map(([k, v]) => `${k}: ${typeof v === 'number' ? fmt(v, Number.isInteger(v) ? 0 : 2) : String(v).slice(0, 40)}`);
    const nested = Object.keys(p).length - scalars.length;
    return scalars.length ? `${scalars.join(' · ')}${nested > 0 ? ` (+${nested} more)` : ''}` : `${Object.keys(p).length} fields`;
  }
  if (p === null || p === undefined) return 'No payload';
  return String(p).slice(0, 80);
}

function preview(p: unknown): string {
  let s: string;
  try {
    s = JSON.stringify(p, null, 1) ?? 'null';
  } catch {
    s = '(unserialisable payload)';
  }
  return s.length > MAX_PREVIEW ? `${s.slice(0, MAX_PREVIEW)}…` : s;
}

/** The newest fleet events; unknown topics / kinds render generically (summary + raw payload). Text wraps. */
export function EventsPanel({ events, now, error, onSelectVehicle, id = 'fleet-sec-events' }: { events: readonly LiveEvent[] | null; now: number; error: string | null; onSelectVehicle: (id: string) => void; id?: string }) {
  return (
    <Section id={id} title="Recent events" right={<span className="num text-data-sm text-text-dim">{events ? events.length : ''}</span>}>
      {error && !events && <p className="px-4 pb-3 text-body-sm text-state-alarm">Events unavailable: {error}.</p>}
      {events && !events.length && <p className="px-4 pb-3 text-body-sm text-text-mid">No events in the last 12 h.</p>}
      {events && events.length > 0 && (
        <ol className="flex flex-col gap-1.5 px-3 pb-3">
          {events.slice(0, 12).map((e) => (
            <li key={`${e.id}-${e.ts}`} className="rounded-surface border border-line-subtle bg-surface-1 px-3 py-2">
              <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-caption">
                <span className="num text-data-sm text-text-hi">{fmtClock(e.ts)}</span>
                <span className="text-text-dim">{fmtAge(now - e.ts)} ago</span>
                <span className="ml-auto break-all rounded-control border border-line-strong px-1.5 text-text-mid">
                  {e.topic} · {e.kind}
                </span>
                {e.vehicleId && VEHICLE_ID_RE.test(e.vehicleId) && (
                  <button type="button" onClick={() => onSelectVehicle(e.vehicleId!)} className="num rounded-control text-data-sm text-accent hover:underline">
                    {e.vehicleId}
                  </button>
                )}
              </div>
              <p className="mt-1 break-words text-body-sm text-text-mid">{describeEvent(e)}</p>
              <details className="mt-1">
                <summary className="cursor-pointer select-none rounded-control text-caption text-text-dim hover:text-text-hi">Payload</summary>
                <pre className="q-scroll mt-1 max-h-40 overflow-auto whitespace-pre-wrap break-all rounded-control bg-void/60 p-2 font-mono text-data-xs text-text-mid">{preview(e.payload)}</pre>
              </details>
            </li>
          ))}
        </ol>
      )}
    </Section>
  );
}
