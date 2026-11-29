/**
 * The categorised story event log (Inspector › Event log; the "Events" tab on phones; embedded by the Service Center).
 * Keeps the old log's presentation (time, glyph, title, detail) and adds category /
 * severity / source filters with counts, coalescing, storyline-step grouping, stable keys, a virtualised drag-to-resize
 * viewport, row details (evidence, actions, causal links), DTC and ledger links, rule ids, seek on click and focus sync.
 */
import { ArrowUp, FilterX, ListFilter, Maximize2, Minimize2 } from 'lucide-react';
import { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import type { PartId, StoryEvent } from '@/story/contracts';
import type { StoryHandle } from '@/story/storySim';
import { revealSection, Section, Tip, usePanel, type PanelBounds } from '@/ui/panels';
import { Button, Icon, IconButton, Skeleton } from '@/ui/primitives';
import { useSim, useSimSelector } from '../simHooks';
import { useStorySelector, useStory } from './hooks';
import { LogFilters } from './log/LogFilters';
import { LogDivider, LogRow } from './log/LogRow';
import { LogResizeHandle } from './log/LogResizeHandle';
import { activeFilterCount, buildLogItems, coalesceStoryEvents, facetCounts, isFiltering, matchesFilters, windowed } from './log/model';
import { buildEffectsIndex, detailView, rowView, type DetailContext, type RowView } from './log/rowView';
import { useIsNarrow } from './log/useIsNarrow';
import { useLogFilters } from './log/useLogFilters';
import { useVirtualList, type ListMode } from './log/useVirtualList';
import { ROW_ESTIMATE_PX, shouldVirtualise, STEP_ESTIMATE_PX } from './log/virtual';
import './log/notify.css';
import { useStoryUi } from './storyUi';
import { STORY_SECTIONS } from './types';

const EMPTY_EVENTS: readonly StoryEvent[] = [];
const LOG_BOUNDS: PanelBounds = { min: 160, max: 960, initial: 360, rail: 0 };
const ANNOUNCE_DELAY_MS = 500;
const ANNOUNCE_CLEAR_MS = 4000;

export function EventLog({ fromS = 0, compact = false }: { fromS?: number; compact?: boolean }) {
  const story = useStory();
  if (!story)
    return (
      <Section id={STORY_SECTIONS.events} title="Event log">
        <p className="px-4 text-body-sm text-text-mid">Scenario events appear when an edge and cloud scenario is loaded.</p>
      </Section>
    );
  return <EventLogBody key={`${story.def.id}:${story.timeline.seed}`} story={story} fromS={fromS} compact={compact} />;
}

function EventLogBody({ story, fromS, compact }: { story: StoryHandle; fromS: number; compact: boolean }) {
  const sim = useSim();
  const { player, timeline } = story;
  const category = story.def.category;
  const baseId = useId();
  const filtersId = `${baseId}-filters`;
  const viewportId = `${baseId}-list`;
  const viewportRef = useRef<HTMLDivElement>(null);

  const all = useStorySelector((st, t) => st.player.eventsUpTo(t), 4) ?? EMPTY_EVENTS;
  const loading = useSimSelector((s) => s.current() === null, 4);
  const focus = useStoryUi((s) => s.eventFocus);
  const selfFocus = useRef<string | null>(null);
  const [expanded, setExpanded] = useState<ReadonlySet<string>>(() => new Set());
  const [announcement, setAnnouncement] = useState('');

  const f = useLogFilters(!compact);
  const panel = usePanel(compact ? 'service.log.height' : 'twin.log.height', LOG_BOUNDS);
  const size = panel.state.size;
  const isMax = size >= LOG_BOUNDS.max;
  const natural = useIsNarrow();

  const win = useMemo(() => windowed(all, fromS), [all, fromS]);
  const shown = useMemo(() => (compact ? win : win.filter((e) => matchesFilters(e, f.filters))), [win, compact, f.filters]);
  const groups = useMemo(() => coalesceStoryEvents(shown), [shown]);
  const items = useMemo(() => buildLogItems(groups, timeline.steps), [groups, timeline.steps]);
  const keys = useMemo(() => items.map((i) => i.key), [items]);
  const views = useMemo<(RowView | null)[]>(() => items.map((i) => (i.type === 'group' ? rowView(i.group, category) : null)), [items, category]);
  const counts = useMemo(() => (compact ? null : facetCounts(win, f.filters)), [compact, win, f.filters]);
  const effectsIndex = useMemo(() => buildEffectsIndex(timeline.events), [timeline.events]);

  const total = win.length;
  const shownCount = shown.length;
  const filtering = !compact && isFiltering(f.filters);

  const mode: ListMode = natural ? 'natural' : shouldVirtualise(items.length, false) ? 'virtual' : 'viewport';
  const estimate = useCallback((i: number) => (items[i]?.type === 'step' ? STEP_ESTIMATE_PX : ROW_ESTIMATE_PX), [items]);
  const list = useVirtualList({ keys, estimate, viewport: viewportRef, mode });

  const ctx = useMemo<DetailContext>(
    () => ({
      eventById: (id) => player.eventById(id),
      effectsOf: (id) => effectsIndex.get(id) ?? EMPTY_EVENTS,
      visibleCount: all.length,
      ruleTitle: (id, t) => player.rulebookAt(t).rules.find((r) => r.id === id)?.title ?? null,
      signerOf: (i) => timeline.ledger[i]?.signer ?? null,
    }),
    [player, effectsIndex, all.length, timeline.ledger],
  );

  // keep the selected event in view when something else selected it
  const focusedKey = useMemo(() => {
    if (!focus) return null;
    for (const v of views) if (v?.memberIds.includes(focus)) return v.key;
    return null;
  }, [focus, views]);
  const scrollToKey = list.scrollToKey;
  useEffect(() => {
    if (focus && focusedKey && focus !== selfFocus.current) scrollToKey(focusedKey);
  }, [focus, focusedKey, scrollToKey]);

  // a filter change returns to the newest events and announces the result (once, after a pause)
  const showNewest = list.showNewest;
  const result = useRef({ shownCount, total });
  result.current = { shownCount, total };
  useEffect(() => {
    if (f.version === 0) return;
    showNewest();
    let clear: ReturnType<typeof setTimeout> | undefined;
    const say = setTimeout(() => {
      const r = result.current;
      setAnnouncement(r.shownCount === 0 && r.total > 0 ? `No events match the filters. ${r.total} hidden.` : `${r.shownCount} of ${r.total} events shown.`);
      clear = setTimeout(() => setAnnouncement(''), ANNOUNCE_CLEAR_MS);
    }, ANNOUNCE_DELAY_MS);
    return () => {
      clearTimeout(say);
      if (clear) clearTimeout(clear);
    };
  }, [f.version, showNewest]);

  const onSeek = useCallback(
    (v: RowView) => {
      sim.seek(Math.max(0, v.t - 1));
      selfFocus.current = v.eventId;
      useStoryUi.getState().set({ eventFocus: v.eventId });
    },
    [sim],
  );
  const onSeekEvent = useCallback(
    (id: string, t: number) => {
      sim.seek(Math.max(0, t - 1));
      useStoryUi.getState().set({ eventFocus: id });
    },
    [sim],
  );
  const onLedger = useCallback((v: RowView) => {
    selfFocus.current = v.eventId;
    useStoryUi.getState().set({ eventFocus: v.eventId });
    revealSection(STORY_SECTIONS.link);
  }, []);
  const onPart = useCallback((part: PartId | null, own: PartId) => {
    const ui = useStoryUi.getState();
    if (part) ui.set({ partFocus: part });
    else if (ui.partFocus === own) ui.set({ partFocus: null });
  }, []);
  const onToggle = useCallback((key: string) => {
    setExpanded((s) => {
      const n = new Set(s);
      if (n.has(key)) n.delete(key);
      else n.add(key);
      return n;
    });
  }, []);

  const focusEvent = focus ? player.eventById(focus) : null;
  const hiddenFocus = filtering && !!focusEvent && win.includes(focusEvent) && !matchesFilters(focusEvent, f.filters);

  const status = compact
    ? `${total} events in this window · synthetic data`
    : filtering
      ? `${shownCount} of ${total} events shown · synthetic data`
      : `${total} ${total === 1 ? 'event' : 'events'} · synthetic data`;

  const right = (
    <div className="flex items-center gap-1">
      {!compact && (
        <Button variant="ghost" size="sm" aria-expanded={f.open} aria-controls={filtersId} onClick={() => f.setOpen(!f.open)}>
          <Icon icon={ListFilter} />
          {filtering ? `Filters · ${activeFilterCount(f.filters)}` : 'Filters'}
        </Button>
      )}
      {!natural && (
        <Tip content={isMax ? 'Restore the event log height' : 'Expand the event log'}>
          <IconButton
            size="sm"
            label="Expand the event log"
            pressed={isMax}
            icon={<Icon icon={isMax ? Minimize2 : Maximize2} />}
            onClick={() => panel.dispatch(isMax ? { type: 'reset' } : { type: 'resize', size: LOG_BOUNDS.max })}
          />
        </Tip>
      )}
    </div>
  );

  let body;
  if (loading) {
    body = (
      <div className="relative" aria-busy="true">
        <Skeleton className="mx-4 my-2 h-10" />
        <Skeleton className="mx-4 my-2 h-10" />
        <Skeleton className="mx-4 my-2 h-10" />
        <p className="sr-only">Loading events…</p>
      </div>
    );
  } else if (total === 0) {
    body = <p className="px-4 py-3 text-body-sm text-text-mid">{fromS > 0 ? 'No events in this window yet.' : 'No events yet. They appear here as the scenario plays.'}</p>;
  } else if (shownCount === 0) {
    body = (
      <div className="px-4 py-3 text-body-sm text-text-mid">
        <p>No events match the filters.</p>
        <p>{`${total} events are hidden.`}</p>
        <Button variant="secondary" size="sm" className="mt-2" onClick={() => f.clear()}>
          Clear filters
        </Button>
      </div>
    );
  } else {
    const slice = items.slice(list.range.start, list.range.end);
    body = (
      <div className="relative mx-2">
        <div
          ref={viewportRef}
          id={viewportId}
          className={natural ? undefined : 'q-notify-viewport'}
          style={natural ? undefined : { height: size }}
        >
          <ol aria-label="Events, most recent first" style={{ paddingTop: list.range.padTop, paddingBottom: list.range.padBottom }}>
            {slice.map((item, k) => {
              const index = list.range.start + k;
              const register = list.register(item.key);
              if (item.type === 'step') return <LogDivider key={item.key} step={item.step} posinset={index + 1} setsize={items.length} register={register} />;
              const view = views[index] as RowView;
              const isOpen = expanded.has(item.key);
              return (
                <LogRow
                  key={item.key}
                  view={view}
                  expanded={isOpen}
                  focused={item.key === focusedKey}
                  detail={isOpen && view.hasDetails ? detailView(item.group, ctx) : null}
                  detailsId={`${baseId}-d-${index}`}
                  posinset={index + 1}
                  setsize={items.length}
                  register={register}
                  onSeek={onSeek}
                  onToggle={onToggle}
                  onPart={onPart}
                  onLedger={onLedger}
                  onSeekEvent={onSeekEvent}
                />
              );
            })}
          </ol>
        </div>
        {list.newAbove > 0 && (
          <div className="pointer-events-none absolute inset-x-0 top-2 z-(--z-content) flex justify-center">
            <Button
              variant="secondary"
              size="sm"
              className="pointer-events-auto"
              aria-label={`Show ${list.newAbove} newer event${list.newAbove === 1 ? '' : 's'}`}
              onClick={list.showNewest}
            >
              <Icon icon={ArrowUp} />
              {`${list.newAbove} newer event${list.newAbove === 1 ? '' : 's'}`}
            </Button>
          </div>
        )}
        {!natural && <LogResizeHandle api={panel} controls={viewportId} />}
      </div>
    );
  }

  return (
    <Section id={STORY_SECTIONS.events} title="Event log" right={right}>
      {!compact && counts && (
        <div id={filtersId} hidden={!f.open} className="px-4 pb-3">
          <LogFilters id={`${baseId}-f`} filters={f.filters} counts={counts} onToggle={f.toggle} />
        </div>
      )}
      {!loading && (
        <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 px-4 pb-2">
          <p className="text-caption text-text-dim">{status}</p>
          {filtering && (
            <Button variant="ghost" size="sm" onClick={() => f.clear()}>
              <Icon icon={FilterX} />
              Clear filters
            </Button>
          )}
        </div>
      )}
      {hiddenFocus && (
        <p className="px-4 pb-2 text-caption text-text-mid">
          The selected event is hidden by the filters.{' '}
          <Button variant="ghost" size="sm" onClick={() => f.clear()}>
            Show all events
          </Button>
        </p>
      )}
      {body}
      <p className="sr-only" role="status" aria-live="polite" aria-atomic="true">
        {announcement}
      </p>
    </Section>
  );
}
