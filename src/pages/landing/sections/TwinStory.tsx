import { Eyebrow } from '@/ui/primitives';
import { TWIN_BEATS } from '../content';
import { SECTION_VH } from '../story';

const LEGEND = [
  { label: 'Measured', swatch: <span className="block h-0.5 w-5 rounded bg-measured" /> },
  { label: 'Model', swatch: <span className="block h-0 w-5 border-t-2 border-dotted border-model" /> },
  { label: 'Twin estimate', swatch: <span className="block h-0 w-5 border-t-2 border-dashed border-twin" /> },
] as const;

/**
 * 01, how it works: three views of one vehicle. Sticky stage. Scrolling picks the beat; each change plays a
 * timed transition (camera flight, model fade, the estimate gliding in and locking on) while the car keeps
 * driving on its own clock. The <h2> is static; the index and the active beat say which view is shown.
 */
export function TwinStory() {
  return (
    <section
      id="how-it-works"
      data-stage="twin"
      aria-labelledby="twin-title"
      className="relative"
      style={{ height: `${SECTION_VH.twin}svh` }}
    >
      <div className="l-sticky l-frame">
        <div aria-hidden="true" className="l-scrim" />
        <div data-obstacle className="l-copy">
          <Eyebrow index="01">How it works</Eyebrow>
          <h2 id="twin-title" className="mt-4 text-balance text-display-2 text-text-hi">
            Three views of one vehicle
          </h2>
          <ol aria-hidden="true" className="l-index mt-6 flex flex-wrap gap-x-5 gap-y-2 text-body-sm font-medium text-text-dim">
            {TWIN_BEATS.map((b, i) => (
              <li key={b.word} data-beat={i} data-active={i === 0} className="flex items-center gap-2">
                <span className="l-index-tick block h-px w-3 bg-line-strong" />
                {b.word}
              </li>
            ))}
          </ol>
          <div className="l-stack mt-5">
            {TWIN_BEATS.map((b, i) => (
              <div key={b.word} data-beat={i} data-active={i === 0} className="l-beat-copy">
                <h3 className="text-h3 text-text-hi">{b.word}</h3>
                <p className="mt-2 max-w-[66ch] text-pretty text-body-lg text-text-mid">{b.body}</p>
              </div>
            ))}
          </div>
        </div>
        <div className="l-stage-slot" data-region="stage" aria-hidden="true" />
        <ul aria-label="Legend" data-obstacle className="l-rail eyebrow flex flex-wrap items-center gap-x-6 gap-y-2 lg:justify-self-end">
          {LEGEND.map((l) => (
            <li key={l.label} className="flex items-center gap-2.5">
              {l.swatch}
              {l.label}
            </li>
          ))}
        </ul>
      </div>
    </section>
  );
}
