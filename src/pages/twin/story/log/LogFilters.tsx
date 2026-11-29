import { CATEGORY_META } from '@/story/categories';
import { CATEGORY_IDS, EVENT_SEVERITIES, EVENT_SOURCES } from '@/story/contracts';
import { Button } from '@/ui/primitives';
import { CategoryIcon } from '../categoryIcons';
import { SEVERITY_COLOR, SEVERITY_GLYPH, SEVERITY_WORD, SOURCE_WORD } from '../vocab';
import type { FacetCounts, FilterGroup, FilterValue, LogFilters as Filters } from './model';
import { FILTER_GROUP_WORD } from './words';

const plural = (n: number): string => `${n} ${n === 1 ? 'event' : 'events'}`;
const Count = ({ n }: { n: number }) => <span className="num text-data-xs text-text-dim">{n}</span>;

export interface LogFiltersProps {
  id: string;
  filters: Filters;
  counts: FacetCounts;
  onToggle: <G extends FilterGroup>(g: G, v: FilterValue<G>) => void;
}

/** Category, severity and source chip groups with cross-filtered counts (every chip is always shown). */
export function LogFilters({ id, filters, counts, onToggle }: LogFiltersProps) {
  return (
    <div>
      <div role="group" aria-labelledby={`${id}-category`}>
        <p id={`${id}-category`} className="label-caps">{FILTER_GROUP_WORD.category}</p>
        <div className="mt-1.5 flex flex-wrap gap-1.5">
          {CATEGORY_IDS.map((c) => {
            const n = counts.category[c];
            return (
              <Button key={c} variant="secondary" size="sm" pressed={filters.category.includes(c)} aria-label={`${CATEGORY_META[c].name}, ${plural(n)}`} onClick={() => onToggle('category', c)}>
                <CategoryIcon id={c} />
                {CATEGORY_META[c].short}
                <Count n={n} />
              </Button>
            );
          })}
        </div>
      </div>
      <div role="group" aria-labelledby={`${id}-severity`} className="mt-3">
        <p id={`${id}-severity`} className="label-caps">{FILTER_GROUP_WORD.severity}</p>
        <div className="mt-1.5 flex flex-wrap gap-1.5">
          {EVENT_SEVERITIES.map((v) => {
            const n = counts.severity[v];
            return (
              <Button key={v} variant="secondary" size="sm" pressed={filters.severity.includes(v)} aria-label={`${SEVERITY_WORD[v]}, ${plural(n)}`} onClick={() => onToggle('severity', v)}>
                <span aria-hidden="true" style={{ color: SEVERITY_COLOR[v] }}>{SEVERITY_GLYPH[v]}</span>
                {SEVERITY_WORD[v]}
                <Count n={n} />
              </Button>
            );
          })}
        </div>
      </div>
      <div role="group" aria-labelledby={`${id}-source`} className="mt-3">
        <p id={`${id}-source`} className="label-caps">{FILTER_GROUP_WORD.source}</p>
        <div className="mt-1.5 flex flex-wrap gap-1.5">
          {EVENT_SOURCES.map((v) => {
            const n = counts.source[v];
            return (
              <Button key={v} variant="secondary" size="sm" pressed={filters.source.includes(v)} aria-label={`${SOURCE_WORD[v]}, ${plural(n)}`} onClick={() => onToggle('source', v)}>
                {SOURCE_WORD[v]}
                <Count n={n} />
              </Button>
            );
          })}
        </div>
      </div>
    </div>
  );
}
