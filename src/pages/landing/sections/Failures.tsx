import { useState } from 'react';
import { Button, Eyebrow, StateChip, Tooltip } from '@/ui/primitives';
import { FAILURES, nb } from '../content';
import { SECTION_VH } from '../story';

const dt = 'text-caption text-text-dim';
const dd = 'min-w-0 text-pretty text-body-sm text-text-hi';

/** A check written out, with `_x` turned into a real subscript (a_x → aₓ, v̇_ref → v̇ with "ref" below). */
function Formula({ text }: { text: string }) {
  return (
    <span className="num">
      {text.split(/_(\w+)/).map((part, i) => (i % 2 ? <sub key={i}>{part}</sub> : part))}
    </span>
  );
}

/**
 * 03, fault injection. Each scroll beat makes one card active while the car behind shows the fault on a
 * loop: the solid (measured) car breaks where the sensor fails, the cyan outline (twin estimate) does not.
 * Below 1280 px (or 800 px of height) the active card sits in the copy column with "Fault N of 5"; from
 * there up the five cards run as a track in the rail, the active one aligned with the copy. On phones the
 * card's facts fold behind "Show fault details" (the stage callout keeps the time to detect in view), so a
 * card never runs off the screen; opened, the card area scrolls rather than cutting text off.
 */
export function Failures() {
  const [more, setMore] = useState(false);
  return (
    <section
      id="failures"
      data-stage="failures"
      aria-labelledby="failures-title"
      className="relative"
      style={{ height: `${SECTION_VH.failures}svh` }}
    >
      <div className="l-sticky l-frame l-frame-fail">
        <div aria-hidden="true" className="l-scrim" />
        <div data-obstacle className="l-copy">
          <Eyebrow index="03">Fault injection</Eyebrow>
          <h2 id="failures-title" className="mt-4 text-balance text-display-2 text-text-hi">
            Faults, injected and isolated.
          </h2>
          <p className="mt-4 hidden max-w-[66ch] text-pretty text-body-lg text-text-mid md:block">
            The catalogue covers 16 fault modes, injected into the simulated data stream. Five are shown on the
            vehicle.
          </p>
        </div>
        <div className="l-stage-slot" data-region="stage" aria-hidden="true" />

        <div data-track-wrap data-obstacle className="l-cards">
          <ol data-track className="l-track">
            {FAILURES.map((f, i) => (
              <li
                key={f.id}
                data-beat={i}
                data-active={i === 0}
                className="l-card flex flex-col rounded-surface border border-line-subtle bg-surface-1 p-4 sm:p-5"
              >
                <div className="flex items-center justify-between gap-3">
                  <span className="text-caption text-text-dim">
                    Fault {i + 1} of {FAILURES.length}
                  </span>
                  <StateChip state={f.state}>{f.stateLabel}</StateChip>
                </div>
                <h3 className="mt-3 text-balance text-h3 text-text-hi">{f.title}</h3>
                <p className="mt-2 text-pretty text-body text-text-mid">{f.body}</p>
                <dl
                  id={`fault-${f.id}-facts`}
                  data-open={more}
                  className="l-more mt-3 grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-1.5 border-t border-line-subtle pt-3"
                >
                  <dt className={dt}>Fault</dt>
                  <dd className={dd}>{f.injection}</dd>
                  <dt className={dt}>Detection</dt>
                  <dd className={dd}>
                    {f.detection}
                    {f.formula ? (
                      <>
                        {' '}
                        <Tooltip content={<Formula text={f.formula} />}>
                          <span className="rounded-control text-caption text-text-dim underline decoration-line-control decoration-dotted underline-offset-2">
                            (formula)
                          </span>
                        </Tooltip>
                      </>
                    ) : null}
                  </dd>
                  <dt className={dt}>Time to detect</dt>
                  <dd className="num text-data-sm text-text-hi">{nb(f.ttd)}</dd>
                  <dt className={dt}>Warning lamp</dt>
                  <dd className={dd}>{f.lamp}</dd>
                </dl>
                <Button
                  variant="ghost"
                  size="sm"
                  className="l-more-toggle -ml-2 mt-2 self-start"
                  aria-expanded={more}
                  aria-controls={`fault-${f.id}-facts`}
                  onClick={() => setMore((m) => !m)}
                >
                  {more ? 'Hide fault details' : 'Show fault details'}
                </Button>
              </li>
            ))}
          </ol>
        </div>
      </div>
    </section>
  );
}
