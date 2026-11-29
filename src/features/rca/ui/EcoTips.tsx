/** Eco-coaching tips for this driver, each with its measured range gain (synthetic). */
import type { EcoTip } from '@/story/contracts';
import { NBSP } from '../derive';
import { SubSection } from './SubSection';

export function EcoTips({ tips }: { tips: readonly EcoTip[] }) {
  const total = tips.reduce((a, t) => a + t.rangeGainKm, 0);
  return (
    <SubSection
      name="eco"
      title="Eco-coaching for this driver"
      right={
        <span className="text-caption text-text-mid">
          Up to{' '}
          <span className="num text-data-sm text-text-hi">
            +{total}
            {NBSP}km
          </span>
        </span>
      }
    >
      <ul className="grid grid-cols-1 gap-2 @min-[560px]:grid-cols-3">
        {tips.map((t) => (
          <li key={t.id} className="flex flex-col gap-1 rounded-control border border-line-subtle bg-surface-1 px-3 py-2.5">
            <div className="flex items-start justify-between gap-2">
              <span className="text-body-sm font-medium text-text-hi">{t.title}</span>
              <span className="num shrink-0 text-data text-text-hi">
                +{t.rangeGainKm}
                {NBSP}km
              </span>
            </div>
            <p className="text-caption text-text-mid">{t.detail}</p>
          </li>
        ))}
      </ul>
      <p className="text-caption text-text-dim">Range gains are this driver’s own, measured on similar trips. Synthetic data.</p>
    </SubSection>
  );
}
