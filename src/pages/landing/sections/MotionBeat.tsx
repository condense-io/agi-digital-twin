import { Chip, Eyebrow, Signal } from '@/ui/primitives';
import { MOTION_BEATS } from '../content';
import { SECTION_VH } from '../story';

/** Raw signal values (enums, gear codes) are data and set in mono; descriptive values stay in sans. */
const isData = (v: string) => /^[A-Z0-9−().\s]+$/.test(v);

/**
 * 04, vehicle dynamics: one timed sequence, started when the section takes the stage: braking, reversing,
 * then a speed breaker, front axle then rear; it loops and restarts on re-entry. The copy follows the same
 * clock. With reduced motion the three beats are stepped by scroll instead, as held poses.
 */
export function MotionBeat() {
  return (
    <section
      id="motion"
      data-stage="motion"
      aria-labelledby="motion-title"
      className="relative"
      style={{ height: `${SECTION_VH.motion}svh` }}
    >
      <div className="l-sticky l-frame">
        <div aria-hidden="true" className="l-scrim" />
        <div data-obstacle className="l-copy">
          <Eyebrow index="04">Vehicle dynamics</Eyebrow>
          <h2 id="motion-title" className="mt-4 text-balance text-display-2 text-text-hi">
            Motion comes from the signals.
          </h2>
          <ol aria-hidden="true" className="l-index mt-6 flex flex-wrap gap-x-5 gap-y-2 text-body-sm font-medium text-text-dim">
            {MOTION_BEATS.map((b, i) => (
              <li key={b.word} data-beat={i} data-active={i === 0} className="flex items-center gap-2">
                <span className="l-index-tick block h-px w-3 bg-line-strong" />
                {b.word}
              </li>
            ))}
          </ol>
          <div className="l-stack mt-5">
            {MOTION_BEATS.map((b, i) => (
              <div key={b.word} data-beat={i} data-active={i === 0} className="l-beat-copy">
                <h3 className="flex flex-wrap items-center gap-x-3 gap-y-1 text-h3 text-text-hi">
                  {b.word}
                  {'gain' in b ? <Chip>{b.gain}</Chip> : null}
                </h3>
                <p className="mt-3 text-data-sm">
                  <span className="num text-accent">
                    <Signal path={b.signal} />
                  </span>{' '}
                  <span className="num text-text-dim">=</span>{' '}
                  <span className={isData(b.value) ? 'num text-text-hi' : 'text-caption text-text-hi'}>{b.value}</span>
                </p>
                <p className="mt-3 max-w-[66ch] text-pretty text-body-lg text-text-mid">{b.note}</p>
              </div>
            ))}
          </div>
        </div>
        <div className="l-stage-slot" data-region="stage" aria-hidden="true" />
      </div>
    </section>
  );
}
