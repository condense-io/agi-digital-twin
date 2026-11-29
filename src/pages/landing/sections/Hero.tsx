import { BRAND } from '@/app/brand';
import { Eyebrow, Stat } from '@/ui/primitives';
import { GhostLink, LaunchLink } from '../ui';

const STATS: readonly { value: string; unit?: string; label: string }[] = [
  { value: '16', label: 'fault modes in the catalogue' },
  { value: '0.3', unit: 's', label: 'to detect a wheel-speed dropout' },
  { value: '45', label: 'channels, each with a twin estimate' },
];

/**
 * The LCP element is the <h1> below: plain text on a CSS poster, painted before any 3D code loads.
 * Region grid (UI spec §4.4): copy, then the stage slot the car is framed in; the stats rail from 1024 px.
 * On phones the copy comes first and the stage band sits under it.
 */
export function Hero() {
  return (
    <section id="top" data-stage="hero" aria-labelledby="hero-title" className="relative">
      <div className="l-frame l-frame-hero" data-order="copy-first">
        <div aria-hidden="true" className="l-scrim" />
        <div data-hero-copy data-obstacle className="l-copy">
          <Eyebrow>{BRAND.product} · {BRAND.agi}</Eyebrow>
          <h1 id="hero-title" className="mt-4 text-balance text-display-1 text-text-hi">
            {BRAND.tagline}
          </h1>
          <p className="mt-4 max-w-[60ch] text-pretty text-lead text-text-mid">
            A physics model predicts every sensor reading on the {BRAND.vehicle}. When a channel disagrees, the twin
            isolates it and substitutes an estimate.
          </p>
          <div className="mt-8 flex flex-wrap items-center gap-3">
            <LaunchLink />
            <GhostLink href="#how-it-works">How it works</GhostLink>
          </div>
        </div>
        <div className="l-stage-slot" data-region="stage" aria-hidden="true" />
        <dl data-obstacle className="l-rail hidden max-w-[52rem] grid-cols-3 gap-8 border-t border-line-subtle pt-5 lg:grid">
          {STATS.map((s) => (
            <Stat key={s.label} value={s.value} unit={s.unit} label={s.label} />
          ))}
        </dl>
      </div>
    </section>
  );
}
