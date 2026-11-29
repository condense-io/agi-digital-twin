import { Factory } from 'lucide-react';
import { useId } from 'react';
import { EOL, EOL_METRIC_EVENT } from '@/features/notification/constants';
import { fmtNum } from '@/pages/twin/story/log/rowView';
import { shortHash } from '@/story/engine/ledger';
import type { StoryHandle } from '@/story/storySim';
import { Card, Chip, Icon } from '@/ui/primitives';
import { BASELINE_WORD, baselineStatus, eolRecordRows, eventByKey } from './model';

const NBSP = ' ';
const withUnit = (v: number, unit: string): string => (unit === '°' ? `${fmtNum(v)}°` : `${fmtNum(v)}${NBSP}${unit}`);

/** The end-of-line baseline record: build, components and the values later diagnoses compare against. */
export function BaselineCard({ story, t }: { story: StoryHandle; t: number }) {
  const id = useId();
  const { timeline } = story;
  const status = baselineStatus(timeline, t);
  const study = timeline.payload.study;
  const rows = eolRecordRows(study);
  const seal = eventByKey(timeline, EOL.seal);
  const manifest = eventByKey(timeline, EOL.manifest);
  const read = !!manifest && t >= manifest.t - 1e-6;
  return (
    <Card as="article" aria-labelledby={id} className="flex flex-col gap-3">
      <div className="flex items-start gap-2">
        <span className="mt-0.5 text-text-mid"><Icon icon={Factory} /></span>
        <h4 id={id} className="min-w-0 flex-1 text-title-sm text-text-hi">Baseline record</h4>
        <Chip>{BASELINE_WORD[status]}</Chip>
      </div>
      {status === 'sealed' && seal?.ledger && (
        <p className="text-caption text-text-mid">{`Ledger block ${seal.ledger.index} · ${shortHash(seal.ledger.hash)}. Signed and sealed with simulated keys.`}</p>
      )}
      <div>
        <p className="label-caps">Build</p>
        <dl className="mt-1.5 grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-1 text-body-sm">
          {rows.build.map((r) => (
            <div key={r.label} className="contents">
              <dt className="text-caption text-text-dim">{r.label}</dt>
              <dd className="text-text-hi">{r.value}</dd>
            </div>
          ))}
        </dl>
      </div>
      <div>
        <p className="label-caps">Components</p>
        {read ? (
          <ul className="mt-1.5 flex flex-col gap-1.5">
            {rows.components.map((c) => (
              <li key={c.label}>
                <span className="block text-body-sm text-text-hi">{c.label}</span>
                <span className="num block text-data-sm text-text-mid">{c.value}</span>
              </li>
            ))}
          </ul>
        ) : (
          <p className="mt-1.5 text-body-sm text-text-mid">Reading the component manifest…</p>
        )}
      </div>
      <div>
        <p className="label-caps">Baseline values</p>
        <table className="mt-1.5 w-full text-body-sm">
          <thead>
            <tr>
              <th scope="col" className="label-caps text-left">Value</th>
              <th scope="col" className="label-caps text-right">Design</th>
              <th scope="col" className="label-caps text-right">This vehicle</th>
            </tr>
          </thead>
          <tbody>
            {(study?.metrics ?? []).map((m) => {
              const ev = EOL_METRIC_EVENT[m.id];
              const at = ev ? eventByKey(timeline, ev) : null;
              const done = !at || t >= at.t - 1e-6;
              return (
                <tr key={m.id}>
                  <td className="py-1 pr-2 text-text-hi">{m.label}</td>
                  <td className="num py-1 text-right text-text-mid">{withUnit(m.before, m.unit)}</td>
                  <td className={done ? 'num py-1 text-right text-text-hi' : 'py-1 text-right text-text-dim'}>{done ? withUnit(m.after, m.unit) : 'Pending'}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <p className="text-caption text-text-dim">Every later diagnosis compares against these values. Synthetic data.</p>
    </Card>
  );
}
