/**
 * RCA detail header: issue type, the DTCs so far (each a link to the DTC library, with its state), the primary
 * resolution path, the synthetic-data chip and the vehicle id.
 */
import { Link } from '@tanstack/react-router';
import { ClipboardCheck, Gauge, Wrench } from 'lucide-react';
import type { IssueType, ResolutionPath } from '@/story/contracts';
import { dtcInfo } from '@/story/dtc';
import { RESOLUTION_WORD } from '@/pages/twin/story/vocab';
import { Chip, SourceChip } from '@/ui/primitives/Chip';
import { cx } from '@/ui/primitives/cx';
import { Icon } from '@/ui/primitives/Icon';
import { Tooltip } from '@/ui/primitives/Tooltip';
import { StateIcon } from '@/ui/StateIcon';
import type { DtcStatus } from '../derive';

const ISSUE = {
  quality: { word: 'Quality issue', icon: ClipboardCheck },
  performance: { word: 'Performance issue', icon: Gauge },
  reliability: { word: 'Reliability issue', icon: Wrench },
} as const;

const DTC_WORD = { pending: 'pending', confirmed: 'confirmed', predicted: 'forecast' } as const;

function DtcChip({ code, state }: DtcStatus) {
  const info = dtcInfo(code);
  const word = DTC_WORD[state];
  return (
    <Tooltip content={`${info ? `${info.title}. ` : ''}Open in the DTC library.`}>
      <Link
        to="/dtc"
        search={{ code }}
        aria-label={`${code}, ${word}${info ? `: ${info.title}` : ''}. Open in the DTC library`}
        className={cx(
          'inline-flex min-h-7 items-center gap-1.5 rounded-control border px-2 text-caption font-medium text-text-hi transition-colors duration-(--dur-fast) hover:bg-surface-2',
          state === 'confirmed' && 'border-state-alarm/55 bg-state-alarm-subtle',
          state === 'pending' && 'border-state-pending/55 bg-state-pending-subtle',
          state === 'predicted' && 'border-dashed border-line-control bg-surface-1',
        )}
      >
        <StateIcon health={state === 'confirmed' ? 'ALARM' : state === 'pending' ? 'PENDING' : 'NO_DATA'} size={11} />
        <span className="num text-data-sm">{code}</span>
        <span className="text-text-mid">{word}</span>
      </Link>
    </Tooltip>
  );
}

export function RcaHeader({ issueType, dtc, resolution, vehicleId }: { issueType: IssueType; dtc: readonly DtcStatus[]; resolution: readonly ResolutionPath[]; vehicleId: string }) {
  const issue = ISSUE[issueType];
  const [first, second] = resolution;
  return (
    <div className="flex flex-col gap-2">
      <div className="flex flex-wrap items-center gap-1.5">
        <Chip>
          <Icon icon={issue.icon} />
          {issue.word}
        </Chip>
        {dtc.length > 0 ? dtc.map((d) => <DtcChip key={d.code} {...d} />) : <span className="text-caption text-text-dim">No DTC yet</span>}
      </div>
      {first && (
        <p className="text-body-sm text-text-mid">
          Primary path: <span className="font-medium text-text-hi">{RESOLUTION_WORD[first]}</span>
          {second ? `, then ${RESOLUTION_WORD[second].toLowerCase()}` : ''}
        </p>
      )}
      <div className="flex flex-wrap items-center gap-2 text-caption text-text-dim">
        <SourceChip />
        <span>
          Vehicle <span className="num text-data-sm text-text-mid">{vehicleId}</span>
        </span>
      </div>
    </div>
  );
}
