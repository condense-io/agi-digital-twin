import { Eyebrow, Signal, Tooltip } from '@/ui/primitives';
import { CHANNEL_COUNT, SENSORS, nb } from '../content';
import { SECTION_VH } from '../story';

const pad = (n: number) => String(n).padStart(2, '0');

/**
 * 02, sensors. The car parks and the shell goes x-ray, then each scroll beat calls out one sensor family:
 * the camera flies to it on a timer and its pins pop in one by one, in step with the list. The <ol> of
 * detail cards is the accessible content; the 3D callout and the visual index are decoration.
 */
export function Sensors() {
  return (
    <section
      id="sensors"
      data-stage="sensors"
      aria-labelledby="sensors-title"
      className="relative"
      style={{ height: `${SECTION_VH.sensors}svh` }}
    >
      <div className="l-sticky l-frame">
        <div aria-hidden="true" className="l-scrim" />
        <div data-obstacle className="l-copy">
          <Eyebrow index="02">Sensors</Eyebrow>
          <h2 id="sensors-title" className="mt-4 text-balance text-display-2 text-text-hi">
            Every channel is cross-checked.
          </h2>
          <p className="mt-4 hidden max-w-[66ch] text-pretty text-body-lg text-text-mid md:block">
            The suite covers {SENSORS.length} sensor families and {CHANNEL_COUNT} channels. Each signal is validated
            against the vehicle model and against redundant channels.
          </p>

          <ol aria-hidden="true" className="l-index l-sensor-index mt-6 grid-cols-2 gap-x-6 gap-y-1 text-body-sm text-text-dim">
            {SENSORS.map((s, i) => (
              <li key={s.id} data-beat={i} data-active={i === 0} className="flex min-w-0 items-center gap-2.5">
                <span className="l-index-tick block h-px w-3 shrink-0 bg-line-strong" />
                <span className="num shrink-0 text-data-sm">{pad(i + 1)}</span>
                <span className="min-w-0">{s.short}</span>
              </li>
            ))}
          </ol>

          <ol className="l-stack mt-6">
            {SENSORS.map((s, i) => (
              <li
                key={s.id}
                data-beat={i}
                data-active={i === 0}
                className="l-beat-copy rounded-surface border border-line-subtle bg-surface-1 p-4 sm:p-5"
              >
                <div className="flex items-baseline justify-between gap-4">
                  <h3 className="text-balance text-h3 text-text-hi">{s.name}</h3>
                  <span className="num shrink-0 text-data-sm text-text-mid">
                    <span className="sr-only">Sample rate </span>
                    {nb(s.rate)}
                  </span>
                </div>
                <p className="mt-2 text-pretty text-body text-text-mid">{s.what}</p>
                <p className="mt-3 text-data-sm">
                  <span className="num text-accent">
                    <Signal path={s.signal} />
                  </span>
                  {s.overlay ? (
                    <>
                      {' '}
                      <Tooltip content="Custom signal added to the COVESA VSS catalogue">
                        <span className="rounded-control text-caption text-text-dim underline decoration-line-control decoration-dotted underline-offset-2">
                          (VSS overlay)
                        </span>
                      </Tooltip>
                    </>
                  ) : null}
                </p>
                <p aria-hidden="true" className="num mt-3 text-data-sm text-text-dim">
                  {pad(i + 1)} / {pad(SENSORS.length)}
                </p>
              </li>
            ))}
          </ol>
        </div>
        <div className="l-stage-slot" data-region="stage" aria-hidden="true" />
      </div>
    </section>
  );
}
