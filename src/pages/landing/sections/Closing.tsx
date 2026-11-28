import { BRAND } from '@/app/brand';
import { CONCEPT_CREDIT as C } from '@/three/car/credits';
import { Eyebrow, SourceChip } from '@/ui/primitives';
import { GhostLink, LaunchLink } from '../ui';

const creditLink = 'text-text-hi underline decoration-line-control underline-offset-2 hover:decoration-accent';

/** Final CTA (the car returns for a closing shot in its stage region), then an opaque footer. */
export function Closing() {
  return (
    <>
      <section data-stage="cta" aria-labelledby="cta-title" className="relative">
        <div className="l-frame">
          <div aria-hidden="true" className="l-scrim" />
          <div data-obstacle className="l-copy">
            <Eyebrow>{BRAND.product}</Eyebrow>
            <h2 id="cta-title" className="mt-4 text-balance text-display-2 text-text-hi">
              Inject a fault. Trace the alarm.
            </h2>
            <p className="mt-4 max-w-[66ch] text-pretty text-body-lg text-text-mid">
              Choose a scenario, inject a fault during the drive and follow the residual from sensor to warning
              lamp. The simulation runs entirely in your browser.
            </p>
            <div className="mt-8 flex flex-wrap gap-3">
              <LaunchLink />
              <GhostLink href="#top">Back to top</GhostLink>
            </div>
          </div>
          <div className="l-stage-slot" data-region="stage" aria-hidden="true" />
        </div>
      </section>

      <footer className="l-cv-footer relative border-t border-line-subtle bg-void">
        <div className="grid gap-10 px-(--page-margin) py-16 lg:grid-cols-[1.2fr_1fr_1fr]">
          <div>
            <p className="eyebrow">
              <span className="text-text-hi">{BRAND.app}</span>
            </p>
            <p className="mt-3 max-w-[48ch] text-pretty text-body text-text-mid">
              {BRAND.product}: {BRAND.tagline.charAt(0).toLowerCase() + BRAND.tagline.slice(1)}
            </p>
            <SourceChip className="mt-6" />
          </div>
          <div>
            <h2 className="label-caps">Disclaimer</h2>
            <p className="mt-3 max-w-[66ch] text-pretty text-body text-text-mid">
              The {BRAND.vehicle} is an illustrative, unbranded vehicle. All signals, scenarios and figures on this
              site come from a simulator, for demonstration only. They are not manufacturer data.
            </p>
          </div>
          <div>
            <h2 className="label-caps">Attribution</h2>
            <ul className="mt-3 space-y-2 text-body text-text-mid">
              <li>Inter and IBM Plex Mono, under the SIL Open Font License</li>
              <li>three.js, React Three Fiber, GSAP and Lenis, under their respective licences</li>
              <li>Signal names follow COVESA VSS; status snapshots follow the rFMS format</li>
              <li>
                Concept coupé (selectable on the twin page): “{C.title}” by {C.author}, {C.holder}, licensed{' '}
                <a className={creditLink} href={C.licenseUrl} target="_blank" rel="noopener noreferrer">
                  {C.license}
                </a>
                , from the{' '}
                <a className={creditLink} href={C.sourceUrl} target="_blank" rel="noopener noreferrer">
                  {C.source}
                </a>{' '}
                repository; based on {C.basedOn}. {C.changes}
              </li>
            </ul>
          </div>
        </div>
        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-line-subtle px-(--page-margin) py-6 text-caption text-text-mid">
          <span>© 2026 {BRAND.app}</span>
          <span>Version 0.1</span>
        </div>
      </footer>
    </>
  );
}
