/** The cloud case: id, similar vehicles and the quality note that QUANTARA's main database receives. */
import type { RcaResult } from '@/story/contracts';
import { SubSection } from './SubSection';

export function CloudCase({ cloud }: { cloud: NonNullable<RcaResult['cloudCase']> }) {
  return (
    <SubSection name="cloud" title="Cloud case">
      <dl className="grid grid-cols-[auto_1fr] items-baseline gap-x-3 gap-y-1.5 rounded-control border border-line-subtle bg-surface-1 px-3 py-2.5">
        <dt className="text-caption text-text-dim">Case</dt>
        <dd className="num text-data-sm text-text-hi">{cloud.id}</dd>
        <dt className="text-caption text-text-dim">Similar vehicles</dt>
        <dd className="num text-data-sm text-text-hi">{cloud.similarVehicles}</dd>
        <dt className="text-caption text-text-dim">Quality note</dt>
        <dd className="text-body-sm text-text-mid">{cloud.note}</dd>
      </dl>
      <p className="text-caption text-text-dim">Received by the QUANTARA main database for quality and engineering. Synthetic data.</p>
    </SubSection>
  );
}
