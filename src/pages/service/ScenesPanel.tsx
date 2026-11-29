/** Service Center: the scenes list (search, origin filter, delete with confirmation). */
import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import { Link } from '@tanstack/react-router';
import { Archive, Cpu, Inbox, Trash2, UserRound } from 'lucide-react';
import type { SceneRecord } from '@/story/contracts';
import { readStored, Section, Segmented, writeStored, type RailItem } from '@/ui/panels';
import { Button, buttonClass, Chip, cx, EmptyState, Icon, IconButton, SearchField, Tooltip } from '@/ui/primitives';
import { CategoryIcon } from '@/pages/twin/story/categoryIcons';
import { filterScenes, isoSeconds, ORIGIN_WORD, relativeTime, sceneCategory, windowText, type OriginFilter, type SceneOrigin } from './sceneModel';
import { deleteStoredScene, SERVICE_SECTIONS, useNow } from './useServiceUi';

const ORIGIN_KEY = 'service.scenes.origin';
const FILTERS: readonly OriginFilter[] = ['all', 'customer', 'edge', 'seeded'];
const ORIGIN_ICON = { customer: UserRound, edge: Cpu, seeded: Archive } as const;

export function scenesRail(n: number): RailItem[] {
  return [
    { target: SERVICE_SECTIONS.stored, label: 'Stored scenes', icon: <Icon icon={Inbox} />, badge: n > 0 ? { count: n, tone: 'neutral', text: `${n} stored scene${n === 1 ? '' : 's'}` } : undefined },
    { target: SERVICE_SECTIONS.legacy, label: 'Legacy scenes', icon: <Icon icon={Archive} /> },
  ];
}

const count = (n: number) => (
  <span className="num text-data-sm text-text-dim">
    <span className="sr-only">Count: </span>
    {n}
  </span>
);

function storedOrigin(): OriginFilter {
  const v = readStored(ORIGIN_KEY);
  return typeof v === 'string' && (FILTERS as readonly string[]).includes(v) ? (v as OriginFilter) : 'all';
}

export function ScenesList({ list, selectedId, onSelect, onDeleted }: { list: readonly SceneRecord[]; selectedId: string | null; onSelect: (id: string) => void; onDeleted: (id: string) => void }) {
  const [query, setQuery] = useState('');
  const [origin, setOrigin] = useState<OriginFilter>(storedOrigin);
  const [say, setSay] = useState('');
  const now = useNow();
  const { stored, legacy } = useMemo(() => filterScenes(list, { query, origin }), [list, query, origin]);
  const storedTotal = useMemo(() => list.filter((r) => r.origin !== 'seeded').length, [list]);
  const shown = stored.length + legacy.length;
  const filtered = query.trim() !== '' || origin !== 'all';

  useEffect(() => {
    const id = setTimeout(() => setSay(`${shown} scene${shown === 1 ? '' : 's'} shown`), 300);
    return () => clearTimeout(id);
  }, [shown]);

  const onKey = (e: KeyboardEvent<HTMLDivElement>) => {
    if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(e.key)) return;
    const target = e.target as HTMLElement;
    if (!target.hasAttribute('data-scene-button')) return;
    const all = Array.from(e.currentTarget.querySelectorAll<HTMLElement>('[data-scene-button]'));
    const i = all.indexOf(target);
    if (i < 0) return;
    e.preventDefault();
    const next = e.key === 'Home' ? 0 : e.key === 'End' ? all.length - 1 : Math.min(all.length - 1, Math.max(0, i + (e.key === 'ArrowDown' ? 1 : -1)));
    all[next]?.focus();
  };

  const deleted = (id: string) => {
    setSay('Scene deleted.');
    document.getElementById(SERVICE_SECTIONS.stored)?.focus();
    onDeleted(id);
  };

  const renderItem = (rec: SceneRecord) => (
    <SceneItem key={rec.id} rec={rec} selected={rec.id === selectedId} now={now} onSelect={onSelect} onDeleted={deleted} />
  );

  return (
    <div className="pb-6" onKeyDown={onKey}>
      <div className="sticky top-0 z-(--z-content) flex flex-col gap-3 bg-base px-4 pb-3 pt-4">
        <SearchField label="Search scenes" placeholder="Search label, scenario or DTC" value={query} onChange={setQuery} />
        <Segmented<OriginFilter>
          size="sm"
          label="Origin"
          value={origin}
          options={[
            { value: 'all', label: 'All' },
            { value: 'customer', label: 'Customer' },
            { value: 'edge', label: 'Edge' },
            { value: 'seeded', label: 'Legacy' },
          ]}
          onChange={(v) => {
            setOrigin(v);
            writeStored(ORIGIN_KEY, v);
          }}
        />
      </div>
      <span className="sr-only" aria-live="polite">
        {say}
      </span>
      {filtered && shown === 0 && (
        <div className="px-4 pb-2">
          <p className="text-body-sm text-text-mid">No scenes match these filters.</p>
          <Button
            variant="ghost"
            size="sm"
            className="-ml-2 mt-1"
            onClick={() => {
              setQuery('');
              setOrigin('all');
              writeStored(ORIGIN_KEY, 'all');
            }}
          >
            Clear filters
          </Button>
        </div>
      )}
      <Section id={SERVICE_SECTIONS.stored} title="Stored scenes" right={count(stored.length)}>
        {storedTotal === 0 && !filtered ? (
          <EmptyState
            icon={<Icon icon={Inbox} size={20} />}
            title="No stored scenes yet"
            action={
              <Link to="/twin" className={buttonClass('secondary', 'sm')}>
                Open the twin
              </Link>
            }
          >
            Scenes appear when a driver saves the last 30 min on the twin or the edge stores one.
          </EmptyState>
        ) : stored.length === 0 ? (
          <p className="px-4 text-body-sm text-text-mid">No scenes match.</p>
        ) : (
          <ul className="flex flex-col gap-2 px-3">{stored.map(renderItem)}</ul>
        )}
      </Section>
      <Section id={SERVICE_SECTIONS.legacy} title="Legacy scenes" right={count(legacy.length)}>
        <p className="px-4 pb-2 text-caption text-text-dim">The earlier twin scenarios, replayed whole with their scripted faults.</p>
        {legacy.length === 0 ? <p className="px-4 text-body-sm text-text-mid">No scenes match.</p> : <ul className="flex flex-col gap-2 px-3">{legacy.map(renderItem)}</ul>}
      </Section>
    </div>
  );
}

function SceneItem({ rec, selected, now, onSelect, onDeleted }: { rec: SceneRecord; selected: boolean; now: number; onSelect: (id: string) => void; onDeleted: (id: string) => void }) {
  const [confirming, setConfirming] = useState(false);
  const cancel = useRef<HTMLButtonElement>(null);
  const trash = useRef<HTMLButtonElement>(null);
  const stored = rec.origin !== 'seeded';
  const cat = sceneCategory(rec);
  const OIcon = ORIGIN_ICON[rec.origin as SceneOrigin];
  const codes = rec.dtc ?? [];
  const tip = stored ? `Stored ${isoSeconds(rec.createdAt)}` : 'Legacy scenario, replayed whole';

  useEffect(() => {
    if (confirming) cancel.current?.focus();
  }, [confirming]);

  return (
    <li className="relative">
      <Tooltip content={tip}>
        <button
          type="button"
          data-scene-button
          data-service-scene={rec.id}
          aria-current={selected ? 'true' : undefined}
          onClick={() => onSelect(rec.id)}
          className={cx(
            'relative flex w-full flex-col gap-1 rounded-control border px-3 py-2.5 text-left transition-colors duration-(--dur-fast)',
            stored && 'pr-11',
            selected ? 'border-accent-line bg-surface-3 before:absolute before:inset-y-2 before:left-0 before:w-0.5 before:rounded-full before:bg-accent' : 'border-line-subtle bg-surface-1 hover:bg-surface-2',
          )}
        >
          <span className="flex items-start gap-2">
            <span className="mt-0.5 shrink-0 text-text-mid">{cat ? <CategoryIcon id={cat} /> : <Icon icon={Archive} />}</span>
            <span className="min-w-0 flex-1 text-title-sm text-text-hi">{rec.label}</span>
          </span>
          <span className="flex flex-wrap items-center gap-x-2 gap-y-1 pl-6 text-caption text-text-mid">
            <Chip>
              <Icon icon={OIcon} />
              {ORIGIN_WORD[rec.origin]}
            </Chip>
            {stored && <span>{relativeTime(rec.createdAt, now)}</span>}
          </span>
          <span className="num pl-6 text-data-sm text-text-dim">{windowText(rec.window, rec.origin === 'seeded')}</span>
          {codes.length > 0 && (
            <span className="flex flex-wrap gap-1 pl-6">
              {codes.slice(0, 3).map((c) => (
                <Chip key={c} className="num">
                  {c}
                </Chip>
              ))}
              {codes.length > 3 && <Chip>{`+${codes.length - 3}`}</Chip>}
            </span>
          )}
        </button>
      </Tooltip>
      {stored && !confirming && (
        <span className="absolute right-1.5 top-1.5">
          <Tooltip content="Delete scene">
            <IconButton ref={trash} size="sm" label={`Delete scene: ${rec.label}`} icon={<Icon icon={Trash2} />} onClick={() => setConfirming(true)} />
          </Tooltip>
        </span>
      )}
      {stored && confirming && (
        <div
          role="group"
          aria-label="Confirm deletion"
          className="mt-1 flex flex-wrap items-center gap-2 rounded-control border border-state-alarm/55 bg-state-alarm-subtle px-3 py-2"
          onKeyDown={(e) => {
            if (e.key === 'Escape') {
              e.stopPropagation();
              setConfirming(false);
              setTimeout(() => trash.current?.focus(), 0);
            }
          }}
        >
          <span className="min-w-0 flex-1 text-body-sm text-text-hi">Delete this scene? This cannot be undone.</span>
          <Button
            variant="secondary"
            size="sm"
            onClick={() => {
              deleteStoredScene(rec.id);
              onDeleted(rec.id);
            }}
          >
            Delete
          </Button>
          <Button ref={cancel} variant="ghost" size="sm" onClick={() => setConfirming(false)}>
            Cancel
          </Button>
        </div>
      )}
    </li>
  );
}
