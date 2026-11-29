import { sha256, shortHash } from '@/story';
import type { StoryHandle } from '@/story/storySim';
import { useStorySelector } from '@/pages/twin/story/hooks';
import { Chip } from '@/ui/primitives';
import { fmtCount, fmtPct, fmtSize, fmtTime } from '../format';
import { NOTE_TONE } from './vocab';
import type { OtaModel } from './useOta';

const DT = 'text-caption text-text-dim';
const DD = 'num text-data-sm text-text-hi';

export function ReleaseCard({ story, model }: { story: StoryHandle; model: OtaModel }) {
  const { rollout, plan } = model;
  const { release, consent, population } = rollout;
  const key = story.timeline.keys.find((k) => k.id === release.signer);
  const digest = shortHash(sha256(`ota|${release.id}|${release.toVersion}|${release.signer}`));
  const noteCount = useStorySelector((_, t) => plan.notes.filter((n) => n.atS <= t + 1e-6).length, 4) ?? 0;
  const notes = plan.notes.slice(0, noteCount);
  return (
    <div className="rounded-surface border border-line-subtle bg-surface-1 p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-title-sm text-text-hi">{release.component}</p>
        <Chip>OTA release</Chip>
      </div>
      <p className="num mt-1 text-data text-text-hi" aria-label={`from ${release.fromVersion} to ${release.toVersion}`}>
        {release.fromVersion} → {release.toVersion}
      </p>
      <dl className="mt-3 grid grid-cols-[auto_1fr] gap-x-3 gap-y-1.5">
        <dt className={DT}>Size</dt>
        <dd className={DD}>{fmtSize(release.sizeMb)}</dd>
        <dt className={DT}>Signed by</dt>
        <dd className="min-w-0 break-words text-body-sm text-text-hi">
          <span className="num text-data-sm">{release.signer}</span>
          {key ? <span className="block text-caption text-text-dim">{`${key.algorithm}, ${key.storage} (simulated)`}</span> : null}
        </dd>
        <dt className={DT}>Image digest</dt>
        <dd className={DD}>{`${digest} (simulated)`}</dd>
        <dt className={DT}>Scope</dt>
        <dd className={DD}>{`${fmtCount(population)} vehicles`}</dd>
        <dt className={DT}>Consent</dt>
        <dd className="text-body-sm text-text-hi">{consent.required ? 'Required: owners opt in' : 'Not required: safety recall, owners are informed'}</dd>
        {consent.required ? (
          <>
            <dt className={DT}>Opt-in</dt>
            <dd className={DD}>{fmtPct(consent.optInPct)}</dd>
          </>
        ) : null}
        <dt className={DT}>Control group</dt>
        <dd className="text-body-sm text-text-hi">Vehicles not yet updated</dd>
      </dl>
      {notes.length ? (
        <ul className="mt-3 flex flex-col gap-1">
          {notes.map((n) => (
            <li key={`${n.atS}-${n.label}`} className="flex gap-2 text-body-sm text-text-hi">
              <span aria-hidden="true" style={{ color: NOTE_TONE[n.tone].color }}>
                {NOTE_TONE[n.tone].glyph}
              </span>
              <span className="min-w-0 flex-1">{n.label}</span>
              <span className="num text-data-sm text-text-dim">{fmtTime(n.atS)}</span>
            </li>
          ))}
        </ul>
      ) : null}
      <p className="mt-3 text-body-sm text-text-mid">Stages widen only while every guard range holds.</p>
    </div>
  );
}
