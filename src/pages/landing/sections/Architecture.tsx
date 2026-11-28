import { Fragment } from 'react';
import { Eyebrow, Signal } from '@/ui/primitives';
import { PIPELINE, TOPICS, VSS_SIGNALS } from '../content';

const K = ({ children }: { children: string }) => <span className="text-text-mid">{children}</span>;
const S = ({ children }: { children: string }) => <span className="text-accent">{children}</span>;

const card = 'rounded-surface border border-line-subtle bg-void/60 p-4 sm:p-5';

/** 05, architecture: an opaque document-flow strip. The canvas behind it sleeps while only this and the footer show. */
export function Architecture() {
  return (
    <section id="architecture" aria-labelledby="arch-title" className="l-cv relative border-y border-line-subtle bg-base">
      <div className="px-(--page-margin) py-(--section-pad-y)">
        <div className="grid gap-8 lg:grid-cols-2 lg:items-end">
          <div>
            <Eyebrow index="05">Architecture</Eyebrow>
            <h2 id="arch-title" className="mt-4 text-balance text-display-2 text-text-hi">
              One pipeline, sensor to twin.
            </h2>
          </div>
          <p className="max-w-[66ch] text-pretty text-body-lg text-text-mid lg:justify-self-end">
            The vehicle and the twin communicate only through a message bus with MQTT semantics, carrying encoded wire
            frames. Replacing the simulator with a live feed needs no change to the twin.
          </p>
        </div>

        <ol className="mt-12 flex flex-col items-stretch lg:flex-row lg:items-center">
          {PIPELINE.map((n, i) => (
            <Fragment key={n.id}>
              {i > 0 ? (
                <li aria-hidden="true" className="l-wire l-wire-v mx-auto h-10 w-6 lg:hidden">
                  <span className="l-packet" style={{ animationDelay: `${i * 0.45}s`, ['--wire-len' as string]: '60px' }} />
                </li>
              ) : null}
              {i > 0 ? (
                <li aria-hidden="true" className="l-wire hidden h-6 min-w-8 flex-1 lg:block">
                  <span className="l-packet" style={{ animationDelay: `${i * 0.45}s`, ['--wire-len' as string]: '120px' }} />
                </li>
              ) : null}
              <li
                className={
                  'rounded-surface border bg-surface-1 px-5 py-4 lg:w-52 lg:shrink-0 ' +
                  (n.id === 'twin' ? 'border-accent-line' : 'border-line-strong')
                }
              >
                <p className="num text-data-sm font-medium text-text-dim">{String(i + 1).padStart(2, '0')}</p>
                <h3 className="mt-2 text-h3 text-text-hi">{n.title}</h3>
                <p className="mt-1 text-pretty text-body-sm text-text-mid">{n.detail}</p>
                <p className="mt-3 text-pretty text-caption text-text-dim">{n.meta}</p>
              </li>
            </Fragment>
          ))}
        </ol>

        <div className="mt-16 grid gap-4 lg:grid-cols-3">
          <div className={card}>
            <h3 className="text-title text-text-hi">Trip stream</h3>
            <p className="mt-1 text-pretty text-body text-text-mid">High-rate batches, keyed by COVESA VSS signal paths.</p>
            <ul className="mt-4 space-y-1.5 text-data-sm">
              {VSS_SIGNALS.map(([sig, unit]) => (
                <li key={sig} className="flex justify-between gap-3">
                  <span className="num min-w-0 text-accent">
                    <Signal path={sig} />
                  </span>
                  <span className="num shrink-0 text-text-mid">{unit}</span>
                </li>
              ))}
            </ul>
          </div>
          <div className={card}>
            <h3 className="text-title text-text-hi">Topics</h3>
            <p className="mt-1 text-pretty text-body text-text-mid">Publish–subscribe with QoS levels, retained status and a Last Will.</p>
            <ul className="mt-4 space-y-3">
              {TOPICS.map(([t, d]) => (
                <li key={t}>
                  <span className="num block break-all text-data-sm text-text-hi">{t}</span>
                  <span className="block text-caption text-text-mid">{d}</span>
                </li>
              ))}
            </ul>
          </div>
          <div className={card}>
            <h3 className="text-title text-text-hi">Status snapshot</h3>
            <p className="mt-1 text-pretty text-body text-text-mid">Low-rate snapshots in rFMS format. They drive the warning-lamp strip.</p>
            <pre className="num mt-4 overflow-x-auto text-data-sm text-text-hi">
              {'{\n  '}
              <K>"triggerType"</K>
              {': { '}
              <K>"triggerType"</K>
              {': '}
              <S>"TELL_TALE"</S>
              {' },\n  '}
              <K>"snapshotData"</K>
              {': {\n    '}
              <K>"wheelBasedSpeed"</K>
              {': 38.0,\n    '}
              <K>"batteryPackRemainingCharge"</K>
              {': 61.8\n  },\n  '}
              <K>"uptimeData"</K>
              {': { '}
              <K>"tellTaleInfo"</K>
              {': [{\n    '}
              <K>"tellTale"</K>
              {': '}
              <S>"ANTI_LOCK_BRAKE_FAILURE"</S>
              {',\n    '}
              <K>"state"</K>
              {': '}
              <S>"YELLOW"</S>
              {'\n  }] }\n}'}
            </pre>
          </div>
        </div>
      </div>
    </section>
  );
}
