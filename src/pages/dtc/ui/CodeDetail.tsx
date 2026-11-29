import { Link } from '@tanstack/react-router';
import { FileSearch, Play } from 'lucide-react';
import { sensorDef } from '@/core/sensors';
import type { DtcEntry } from '@/story/contracts';
import { CATEGORY_META } from '@/story/categories';
import { ALL_DTCS, dtcInfo } from '@/story/dtc';
import { PARTS } from '@/story/parts';
import { BASE_RULEBOOK } from '@/story/rulebook';
import { Section } from '@/ui/panels';
import { LAMP_STATE_LABEL } from '@/ui/health';
import { TELL_TALE_NAME } from '@/ui/tellTaleGlyphs';
import { TellTaleIcon } from '@/ui/TellTaleIcon';
import { Button, Card, Chip, EmptyState, Icon } from '@/ui/primitives';
import { fmt } from '@/pages/twin/format';
import { CategoryIcon } from '@/pages/twin/story/categoryIcons';
import { RESOLUTION_WORD, SEVERITY_GLYPH, SEVERITY_WORD } from '@/pages/twin/story/vocab';
import { closeMatches } from '../search';
import { PART_VIEW } from '../partView';
import { storiesForCode } from '../storyLinks';
import { codeSearch } from '../url';
import { DRIVABILITY_WORD, DTC_SEVERITY, PART_SUBSYSTEM_WORD, PATH_ACTOR, RULE_TONE, TONE_TEXT } from '../vocab';
import { PartLocator } from './PartLocator';
import { CloseMatchLinks } from './CodeList';
import { SafetyMark, SeverityChip } from './SeverityChip';

export type DetailSelection = { kind: 'known'; code: string } | { kind: 'unknown'; code: string; wellFormed: boolean };

const NBSP = ' ';

/** The Code detail panel body: everything a technician needs about one code, or the unknown-code state. */
export function CodeDetail({ selection, entry, onFramePart, onPicked }: { selection: DetailSelection; entry: DtcEntry | null; onFramePart: () => void; onPicked?: (code: string) => void }) {
  if (selection.kind === 'unknown' || !entry) {
    const code = selection.code;
    const wellFormed = selection.kind === 'unknown' ? selection.wellFormed : true;
    const close = closeMatches(code);
    return (
      <div className="pb-8 pt-2">
        <EmptyState
          icon={<Icon icon={FileSearch} size={20} />}
          title={wellFormed ? `${code} is not in this library` : `“${code}” is not a trouble code`}
        >
          {wellFormed
            ? close.length > 0
              ? `The library holds ${ALL_DTCS.length} codes. Close matches are listed below.`
              : `The library holds ${ALL_DTCS.length} codes. No close match was found.`
            : 'Codes have a letter and four characters, for example P0A80.'}
        </EmptyState>
        <CloseMatchLinks items={close} onPicked={onPicked} />
      </div>
    );
  }
  const part = PARTS[entry.part];
  const sev = DTC_SEVERITY[entry.severity];
  const rules = entry.rules.map((id) => BASE_RULEBOOK.rules.find((r) => r.id === id)).filter((r): r is NonNullable<typeof r> => !!r);
  const stories = storiesForCode(entry.code);
  const related = (entry.related ?? []).map((c) => dtcInfo(c)).filter((d): d is DtcEntry => !!d);
  return (
    <div className="pb-8">
      <div className="px-4 pb-2 pt-4">
        <p className="num text-data-lg text-text-hi">{entry.code}</p>
        <h3 id="dtclib-detail-heading" tabIndex={-1} className="mt-1 text-title text-text-hi outline-none">
          {entry.title}
        </h3>
        <div className="mt-3 flex flex-wrap gap-2">
          <SeverityChip severity={entry.severity} />
          <Chip>
            <SafetyMark safe={entry.safety} />
          </Chip>
          <Chip>Drivability: {DRIVABILITY_WORD[entry.drivability]}</Chip>
        </div>
        <p className="mt-3 text-body text-text-mid">{entry.summary}</p>
      </div>

      <Section id="dtclib-sec-where" title="Where it is" level={4}>
        <div className="px-4">
          <p className="text-title-sm text-text-hi">{part.name}</p>
          <p className="text-caption text-text-dim">{PART_SUBSYSTEM_WORD[part.subsystem]}</p>
          <p className="mt-1 text-body-sm text-text-mid">{PART_VIEW[entry.part].where}</p>
          <div className="mt-3">
            <PartLocator part={entry.part} tone={sev.effectTone} />
          </div>
          <div className="mt-3">
            <Button variant="secondary" size="sm" onClick={onFramePart}>
              Frame the part
            </Button>
          </div>
        </div>
      </Section>

      <Section id="dtclib-sec-what" title="What happens" level={4}>
        <div className="px-4">
          <p className="text-body text-text-mid">{entry.description}</p>
          <p className="label-caps mt-4 pb-2">Symptoms</p>
          <ul className="list-disc space-y-1 pl-5 text-body-sm text-text-hi marker:text-text-dim">
            {entry.symptoms.map((s) => (
              <li key={s}>{s}</li>
            ))}
          </ul>
        </div>
      </Section>

      <Section id="dtclib-sec-causes" title="Likely causes" level={4}>
        <ol className="space-y-3 px-4">
          {entry.causes.map((c, i) => (
            <li key={c.text}>
              <div className="grid grid-cols-[auto_minmax(0,1fr)_auto] items-baseline gap-x-3">
                <span className="num text-data-sm text-text-dim">{i + 1}</span>
                <span className="text-body-sm text-text-hi">{c.text}</span>
                <span className="num text-data-sm text-text-mid">{`${Math.round(c.likelihood * 100)}${NBSP}%`}</span>
              </div>
              <div aria-hidden="true" className="mt-1.5 h-1.5 rounded-full bg-surface-2">
                <div className="h-full rounded-full bg-accent" style={{ width: `${c.likelihood * 100}%` }} />
              </div>
            </li>
          ))}
        </ol>
      </Section>

      <Section id="dtclib-sec-rules" title="Edge rules" level={4}>
        <ul className="space-y-3 px-4">
          {rules.map((r) => (
            <li key={r.id}>
              <Card as="div" className="!p-4">
                <p className="flex flex-wrap items-baseline gap-x-2">
                  <span className="num text-data-sm text-text-hi">{r.id}</span>
                  <span className="text-caption text-text-mid">
                    <span aria-hidden="true" className={TONE_TEXT[RULE_TONE[r.severity]]}>
                      {SEVERITY_GLYPH[r.severity]}
                    </span>{' '}
                    {SEVERITY_WORD[r.severity]}
                  </span>
                </p>
                <p className="mt-1 text-title-sm text-text-hi">{r.title}</p>
                <dl className="mt-2 grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-1 text-body-sm">
                  <dt className="text-text-dim">Condition</dt>
                  <dd className="text-text-hi">{r.condition}</dd>
                  <dt className="text-text-dim">Edge action</dt>
                  <dd className="text-text-hi">{r.action}</dd>
                  <dt className="text-text-dim">Origin</dt>
                  <dd className="text-text-hi">{`Factory rule · rulebook ${BASE_RULEBOOK.version}`}</dd>
                </dl>
              </Card>
            </li>
          ))}
        </ul>
      </Section>

      <Section id="dtclib-sec-paths" title="Resolution paths" level={4}>
        <ol className="space-y-3 px-4">
          {entry.resolution.map((r, i) => (
            <li key={r.path} className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-3">
              <span className="num text-data-sm text-text-dim">{i + 1}</span>
              <div>
                <p className="text-title-sm text-text-hi">{RESOLUTION_WORD[r.path]}</p>
                <p className="text-caption text-text-dim">{PATH_ACTOR[r.path]}</p>
                <p className="mt-1 text-body-sm text-text-mid">{r.text}</p>
              </div>
            </li>
          ))}
          <li className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-3">
            <span aria-hidden="true" className="num text-data-sm text-text-dim">
              +
            </span>
            <div>
              <p className="text-title-sm text-text-hi">Cloud</p>
              <p className="mt-1 text-body-sm text-text-mid">{CATEGORY_META.rca.cloud}</p>
            </div>
          </li>
        </ol>
      </Section>

      <Section id="dtclib-sec-parts" title="Parts and labour" level={4}>
        <div className="px-4">
          <ul className="list-disc space-y-1 pl-5 text-body-sm text-text-hi marker:text-text-dim">
            {entry.partsToPrepare.map((p) => (
              <li key={p}>{p}</li>
            ))}
          </ul>
          <p className="mt-3 flex items-baseline gap-2">
            <span className="text-caption text-text-dim">Labour</span>
            <span className="num text-data text-text-hi">{`${fmt(entry.labourH, 1)}${NBSP}h`}</span>
          </p>
        </div>
      </Section>

      <Section id="dtclib-sec-signals" title="Signals and lamps" level={4}>
        <div className="px-4">
          <ul className="space-y-2">
            {entry.signals.map((id) => {
              const d = sensorDef(id);
              return (
                <li key={id} className="flex flex-wrap items-baseline gap-x-2">
                  <span className="text-body-sm text-text-hi">{d.label}</span>
                  <span className="num text-data-xs text-text-dim">{id}</span>
                  {d.unit ? <span className="text-caption text-text-mid">{d.unit}</span> : null}
                </li>
              );
            })}
          </ul>
          {entry.lamps.length === 0 ? (
            <p className="mt-3 text-body-sm text-text-mid">No warning lamp.</p>
          ) : (
            <ul className="mt-3 space-y-2">
              {entry.lamps.map((id) => (
                <li key={id} className="flex items-center gap-2 text-body-sm text-text-hi">
                  <TellTaleIcon id={id} state={sev.lamp} size={20} />
                  <span>
                    {TELL_TALE_NAME[id]}
                    {` (${LAMP_STATE_LABEL[sev.lamp]})`}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </div>
      </Section>

      {entry.industryNote ? (
        <Section id="dtclib-sec-note" title="Industry note" level={4}>
          <p className="px-4 text-body-sm text-text-mid">{entry.industryNote}</p>
        </Section>
      ) : null}

      {related.length > 0 ? (
        <Section id="dtclib-sec-related" title="Related codes" level={4}>
          <ul className="space-y-2 px-4">
            {related.map((d) => (
              <li key={d.code}>
                <Link to="/dtc" search={codeSearch(d.code)} onClick={() => onPicked?.(d.code)} className="flex flex-wrap items-baseline gap-x-3 text-body-sm text-accent hover:text-accent-hover">
                  <span className="num text-data-sm">{d.code}</span>
                  <span>{d.title}</span>
                </Link>
              </li>
            ))}
          </ul>
        </Section>
      ) : null}

      <Section id="dtclib-sec-twin" title="Play on the twin" level={4}>
        <div className="space-y-3 px-4">
          {stories.length === 0 ? <p className="text-body-sm text-text-mid">No twin scenario features this code yet.</p> : null}
          {stories.map((s) => (
            <Link
              key={s.id}
              to="/twin"
              search={{ sc: s.id }}
              className="block rounded-surface border border-line-subtle bg-surface-1 p-4 transition-colors duration-(--dur-fast) hover:border-line-strong"
            >
              <span className="flex items-center gap-2 text-caption text-text-dim">
                <CategoryIcon id={s.category} />
                {s.categoryName}
              </span>
              <span className="mt-1 block text-title-sm text-text-hi">{s.title}</span>
              <span className="mt-1 block text-caption text-text-mid">{s.summary}</span>
              <span className="mt-2 flex items-center gap-1 text-caption text-accent">
                <Icon icon={Play} />
                Play on the twin
              </span>
            </Link>
          ))}
        </div>
      </Section>
    </div>
  );
}
