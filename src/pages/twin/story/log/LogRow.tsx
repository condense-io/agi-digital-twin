import { Link } from '@tanstack/react-router';
import { CalendarClock, ChevronDown, Link2 } from 'lucide-react';
import { memo, type ReactNode } from 'react';
import { CATEGORY_META } from '@/story/categories';
import type { PartId, StoryStep } from '@/story/contracts';
import { cx, Icon, IconButton } from '@/ui/primitives';
import { fmtTime } from '../../format';
import { CategoryIcon } from '../categoryIcons';
import type { DetailLine, DetailView, RowView } from './rowView';
import { PROACTIVE_WORD } from './words';

export interface LogRowProps {
  view: RowView; expanded: boolean; focused: boolean; detail: DetailView | null; detailsId: string;
  posinset: number; setsize: number; register: (el: HTMLElement | null) => void;
  onSeek: (view: RowView) => void; onToggle: (key: string) => void;
  onPart: (part: PartId | null, own: PartId) => void; onLedger: (view: RowView) => void;
  onSeekEvent: (id: string, t: number) => void;
}

const DTC_LINK = 'num inline-flex items-center rounded-control border border-line-subtle bg-surface-2 px-1.5 text-data-xs text-text-hi hover:border-line-strong';

export function DtcLink({ code }: { code: string }) {
  return (
    <Link to="/dtc" search={{ code }} className={DTC_LINK} aria-label={`${code}: open in the DTC library`}>
      {code}
    </Link>
  );
}

function Block({ caption, children }: { caption: string; children: ReactNode }) {
  return (
    <div>
      <p className="label-caps">{caption}</p>
      <ul className="mt-1 flex flex-col gap-0.5 text-caption text-text-mid">{children}</ul>
    </div>
  );
}

function Line({ line }: { line: DetailLine }) {
  if (line.dtc) {
    const rest = line.text.startsWith(line.dtc) ? line.text.slice(line.dtc.length) : ` ${line.text}`;
    return (
      <li className={cx(line.mono && 'num')}>
        <DtcLink code={line.dtc} />
        {rest}
      </li>
    );
  }
  return <li className={cx(line.mono && 'num')}>{line.text}</li>;
}

function Details({ id, d, onSeekEvent }: { id: string; d: DetailView; onSeekEvent: (id: string, t: number) => void }) {
  const seekItem = (c: { id: string; t: number; title: string }) => (
    <li key={c.id}>
      <button
        type="button"
        className="text-left text-caption text-accent hover:text-accent-hover"
        aria-label={`Seek to ${fmtTime(c.t)}: ${c.title}`}
        onClick={() => onSeekEvent(c.id, c.t)}
      >
        <span className="num">{fmtTime(c.t)}</span> {c.title}
      </button>
    </li>
  );
  return (
    <div id={id} className="q-notify-details mt-2 flex flex-col gap-2 rounded-control border border-line-subtle bg-surface-1 px-3 py-2.5">
      <p className="text-caption text-text-dim">
        {d.kindWord}
        {d.stageWord ? ` · ${d.stageWord}` : ''}
      </p>
      {d.evidence.length > 0 && <Block caption="Evidence">{d.evidence.map((l) => <Line key={l.key} line={l} />)}</Block>}
      {d.actions.length > 0 && <Block caption="Actions">{d.actions.map((l) => <Line key={l.key} line={l} />)}</Block>}
      {d.causes.length > 0 && <Block caption="Caused by">{d.causes.map(seekItem)}</Block>}
      {d.effects.length > 0 && <Block caption="Led to">{d.effects.map(seekItem)}</Block>}
      {(d.link || d.ledger) && (
        <Block caption="Secured link">
          {d.link && <li>{d.link}</li>}
          {d.ledger && <li>{d.ledger}</li>}
        </Block>
      )}
      {d.rule && <Block caption="Rule"><li>{d.rule}</li></Block>}
      {d.notify && <Block caption="Notification"><li>{d.notify}</li></Block>}
      {d.capture && <Block caption="Scene"><li>{d.capture}</li></Block>}
      {d.gate && <Block caption="Approval"><li>{d.gate}</li></Block>}
      {d.rulebook && <Block caption="Rulebook"><li>{d.rulebook}</li></Block>}
      {d.members && (
        <Block caption="Occurrences">
          {d.members.map((m) => (
            <li key={m.id} className="num">{m.time}</li>
          ))}
        </Block>
      )}
    </div>
  );
}

/** One log row: a seek button (the old log's presentation), a disclosure, badges and optional details. */
export const LogRow = memo(function LogRow({ view, expanded, focused, detail, detailsId, posinset, setsize, register, onSeek, onToggle, onPart, onLedger, onSeekEvent }: LogRowProps) {
  const part = view.part;
  return (
    <li
      ref={register}
      aria-posinset={posinset}
      aria-setsize={setsize}
      className={cx('q-notify-row rounded-control border-l-2 px-2 py-1.5', focused ? 'border-accent bg-surface-3' : 'border-transparent hover:bg-surface-2')}
      onPointerEnter={() => part && onPart(part, part)}
      onPointerLeave={() => part && onPart(null, part)}
    >
      <button
        type="button"
        className="q-notify-main rounded-control"
        aria-label={view.ariaLabel}
        aria-current={focused || undefined}
        onClick={() => onSeek(view)}
        onFocus={() => part && onPart(part, part)}
        onBlur={() => part && onPart(null, part)}
      >
        <span className="num mt-0.5 text-data-sm text-text-dim">{view.time}</span>
        <span aria-hidden="true" className="mt-0.5 text-caption" style={{ color: view.color }}>{view.glyph}</span>
        <span className="min-w-0">
          <span className="block text-body-sm text-text-hi">{view.title}</span>
          {view.detail && <span className="block text-caption text-text-mid">{view.detail}</span>}
        </span>
      </button>
      {view.hasDetails && (
        <IconButton
          className="q-notify-disclosure"
          size="sm"
          label={`Details for ${view.title}`}
          aria-expanded={expanded}
          aria-controls={detailsId}
          icon={<Icon icon={ChevronDown} className={expanded ? 'rotate-180' : undefined} />}
          onClick={() => onToggle(view.key)}
        />
      )}
      <div className="q-notify-meta mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-caption text-text-dim">
        <span>{view.sourceWord}</span>
        {view.foreignCategory && (
          <span className="inline-flex items-center gap-1">
            <CategoryIcon id={view.foreignCategory} /> {CATEGORY_META[view.foreignCategory].short}
          </span>
        )}
        {view.proactive && (
          <span className="inline-flex items-center gap-1 rounded-control border border-accent-line bg-accent-subtle px-1.5 font-medium text-text-hi">
            <Icon icon={CalendarClock} /> {PROACTIVE_WORD}
          </span>
        )}
        {view.repeat && <span>{view.repeat}</span>}
        {view.dtc.map((code) => (
          <DtcLink key={code} code={code} />
        ))}
        {view.ledgerIndex !== null && (
          <button
            type="button"
            className="inline-flex items-center gap-1 rounded-control px-1 text-caption text-text-mid hover:bg-surface-2 hover:text-text-hi"
            aria-label={`Ledger block ${view.ledgerIndex}: show in the secured link`}
            onClick={() => onLedger(view)}
          >
            <Icon icon={Link2} /> Block {view.ledgerIndex}
          </button>
        )}
        {view.ruleId && <span className="num text-data-xs">{view.ruleId}</span>}
      </div>
      {expanded && detail && <Details id={detailsId} d={detail} onSeekEvent={onSeekEvent} />}
    </li>
  );
});

/** A storyline step divider between groups of rows. */
export function LogDivider({ step, posinset, setsize, register }: { step: StoryStep; posinset: number; setsize: number; register: (el: HTMLElement | null) => void }) {
  return (
    <li ref={register} aria-posinset={posinset} aria-setsize={setsize} className="flex items-center gap-2 px-2 pb-1 pt-3">
      <span className="text-caption font-medium text-text-dim">
        <span className="sr-only">Storyline step: </span>
        <span className="num">{fmtTime(step.t, false)}</span> · {step.title}
      </span>
      <span aria-hidden="true" className="h-0 flex-1 border-t border-line-subtle" />
    </li>
  );
}
