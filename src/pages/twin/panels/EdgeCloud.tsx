// Live vehicle: the edge → cloud chain for this car, read from the ops event log (/api/events).
// Edge incident (cause, DTC, local action) → cloud RCA (Bayesian ranking + model triage) → twin validation → reroute.
import { useEffect, useState } from 'react';
import { fetchEvents } from '@/data/live/api';
import type { LiveEvent } from '@/data/live/types';

type P = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
const word = (s: unknown) => String(s ?? '').replace(/_/g, ' ');
const pct = (x: unknown) => (typeof x === 'number' ? `${Math.round(x * 100)} %` : '');
const ago = (ts: number) => `${Math.max(0, Math.round(Date.now() / 1000 - ts))} s ago`;

export function EdgeCloudChain({ vehicleId, wide = false, events }: { vehicleId: string; wide?: boolean; events?: readonly LiveEvent[] }) {
  const [own, setOwn] = useState<LiveEvent[]>([]);
  useEffect(() => {
    if (events) return; // the caller already polls the event log
    const ac = new AbortController();
    const tick = () => fetchEvents({ limit: 500 }, ac.signal).then((p) => setOwn(p.events.filter((e) => e.vehicleId === vehicleId))).catch(() => {});
    tick();
    const h = setInterval(tick, 4000);
    return () => { ac.abort(); clearInterval(h); };
  }, [vehicleId, events]);
  const evs = events ? events.filter((e) => e.vehicleId === vehicleId) : own;

  const last = (k: string) => evs.find((e) => e.kind === k);
  const edge = last('escalation') ?? last('security');
  const rca = last('rca'), twin = last('twin'), route = last('route');
  const inc: P = (edge?.payload as P)?.incident ?? {};
  const r: P = (rca?.payload as P) ?? {}, tr: P = r.triage ?? {};
  const tw: P = ((twin?.payload as P) ?? {}).twin ?? {};
  const rt: P = (route?.payload as P) ?? {};
  const ch: P = rt.choice ?? rt.nearest ?? {};

  return (
    <div className={wide ? 'py-2 text-body-sm' : 'mt-3 rounded-control border border-line bg-surface-2 px-3 py-2.5 text-body-sm'}>
      <div className="mb-2 font-medium text-text-hi">Edge → Cloud chain · {vehicleId} (live from Condense)</div>
      {!edge ? (
        <p className="text-text-dim">No incident on {vehicleId} yet. Inject a fault on this car; the edge acts first and escalates only what it cannot resolve.</p>
      ) : (
        <ol className={wide ? 'grid grid-cols-2 gap-4 xl:grid-cols-4' : 'space-y-2.5'}>
          <Step n="1" title={`Edge model · ${ago(edge.ts)}`}>
            Detected <b className="text-text-hi">{word(inc.cause)}</b>
            {inc.evidence?.dtc ? <> (DTC <span className="num">{inc.evidence.dtc}</span>)</> : null}, confidence {pct(inc.confidence)}.
            Acted locally: <b className="text-text-hi">{(inc.actions ?? []).map(word).join(', ') || 'none'}</b>, then escalated ({(edge.payload as P).reasons?.map(word).join(', ')}).
          </Step>
          <Step n="2" title={rca ? `Cloud RCA · ${ago(rca.ts)}` : 'Cloud RCA · waiting…'}>
            {rca ? (
              <>
                Root cause: <b className="text-text-hi">{word(r.top)}</b>
                {tr.part ? <> · part <b className="text-text-hi">{word(tr.part)}</b></> : null}
                {tr.severity != null ? <> · severity {tr.severity}/5</> : null}
                <ul className="mt-1 space-y-0.5">
                  {(r.hypotheses ?? []).slice(0, 3).map((h: P) => (
                    <li key={h.cause} className="flex justify-between gap-2 text-text-mid"><span>{word(h.cause)}</span><span className="num">{pct(h.posterior)}</span></li>
                  ))}
                </ul>
                {tr.rationale ? <p className="mt-1 text-text-mid">“{tr.rationale}”</p> : null}
                {tr.service_note ? <p className="mt-1 text-text-dim">Service: {tr.service_note}</p> : null}
                <p className="mt-1 text-caption text-text-dim">{tr.source === 'llm' ? `AI model ${tr.model ?? ''}` : 'rule fallback'} on top of Bayesian ranking</p>
              </>
            ) : null}
          </Step>
          <Step n="3" title={twin ? `Digital twin check · ${ago(twin.ts)}` : 'Digital twin check · waiting…'}>
            {twin ? (
              <>
                Physics fit {tw.ok ? 'confirms' : 'does not confirm'} the cause (error {Number(tw.rmse_fit).toFixed(2)} vs {Number(tw.rmse_nominal).toFixed(2)} nominal)
                {tw.recommended_cap != null ? <>, recommended power cap {pct(tw.recommended_cap)}</> : null}.
              </>
            ) : null}
          </Step>
          {route ? (
            <Step n="4" title={`Route optimiser · ${ago(route.ts)}`}>
              Rerouted to <b className="text-text-hi">{ch.station}</b>, {ch.distance_km} km, ETA {ch.eta_min} min ({word(rt.reason)}).
            </Step>
          ) : null}
        </ol>
      )}
    </div>
  );
}

function Step({ n, title, children }: { n: string; title: string; children: React.ReactNode }) {
  return (
    <li className="flex gap-2">
      <span className="num mt-0.5 flex size-5 shrink-0 items-center justify-center rounded-full border border-accent-line text-caption text-accent">{n}</span>
      <div><div className="text-caption uppercase tracking-wide text-text-dim">{title}</div><div className="text-text-mid">{children}</div></div>
    </li>
  );
}
