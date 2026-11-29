/** The freeze frame stored when the DTC was confirmed: channel, value with unit, limit (with in / out glyph). */
import type { RcaResult } from '@/story/contracts';
import { fmtTime } from '@/pages/twin/format';
import { Button } from '@/ui/primitives/Button';
import { StateIcon } from '@/ui/StateIcon';
import { breaches, dpOf, fmtNum, limitText, NBSP } from '../derive';
import type { FreezeLimit } from '../types';
import { SubSection } from './SubSection';

export function FreezeFrame({ rca, limits, onSeek }: { rca: RcaResult; limits: Readonly<Record<string, FreezeLimit>>; onSeek: (t: number) => void }) {
  const ff = rca.freezeFrame;
  return (
    <SubSection
      name="freeze"
      title="Freeze frame"
      right={
        <Button variant="ghost" size="sm" onClick={() => onSeek(ff.t)} aria-label={`Seek to the freeze frame at ${fmtTime(ff.t)}`}>
          <span className="num">{fmtTime(ff.t)}</span>
        </Button>
      }
    >
      <table className="w-full border-collapse text-left">
        <caption className="sr-only">Freeze frame values at {fmtTime(ff.t)}. Synthetic data.</caption>
        <thead>
          <tr className="border-b border-line-strong">
            <th scope="col" className="label-caps py-1.5 pr-2 text-text-dim">
              Channel
            </th>
            <th scope="col" className="label-caps py-1.5 pr-2 text-right text-text-dim">
              Value
            </th>
            <th scope="col" className="label-caps py-1.5 text-right text-text-dim">
              Limit
            </th>
          </tr>
        </thead>
        <tbody>
          {ff.values.map((v) => {
            const lim = limits[v.channel];
            const text = limitText(lim, v.unit);
            const over = breaches(v.value, lim);
            return (
              <tr key={v.channel} className="border-b border-line-subtle align-top">
                <th scope="row" className="py-2 pr-2 text-body-sm font-normal text-text-hi">
                  {v.label}
                  <span className="num hidden text-data-xs text-text-dim @min-[420px]:block">{v.channel}</span>
                </th>
                <td className="py-2 pr-2 text-right whitespace-nowrap">
                  <span className="num text-data text-text-hi">{fmtNum(v.value, dpOf(v.value))}</span>
                  <span className="text-caption text-text-dim">
                    {NBSP}
                    {v.unit}
                  </span>
                </td>
                <td className="py-2 text-right text-caption text-text-mid">
                  {text ? (
                    <span className="inline-flex items-center justify-end gap-1 whitespace-nowrap">
                      <StateIcon health={over ? 'ALARM' : 'NORMAL'} size={11} />
                      <span className={over ? 'text-text-hi' : undefined}>{text}</span>
                      <span className="sr-only">{over ? ', outside the limit' : ', within the limit'}</span>
                    </span>
                  ) : (
                    <span aria-label="no limit">—</span>
                  )}
                  {lim?.note && <span className="block text-text-dim">{lim.note}</span>}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </SubSection>
  );
}
