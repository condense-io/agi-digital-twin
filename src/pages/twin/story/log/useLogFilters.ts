import { useCallback, useEffect, useRef, useState } from 'react';
import { readStored, writeStored } from '@/ui/panels';
import { EMPTY_FILTERS, parseStoredFilters, serialiseFilters, toggleFilter, type FilterGroup, type FilterValue, type LogFilters } from './model';

export const FILTERS_KEY = 'twin.log.filters';

interface State { filters: LogFilters; open: boolean; version: number }

const NOOP = (): void => undefined;

/** Filter state of the event log, remembered per viewer. `enabled === false` (compact) never reads or writes storage. */
export function useLogFilters(enabled: boolean): {
  filters: LogFilters; open: boolean; version: number;
  toggle: <G extends FilterGroup>(group: G, value: FilterValue<G>) => void;
  clear: () => void; setOpen: (v: boolean) => void;
} {
  const [state, setState] = useState<State>(() => {
    if (!enabled) return { filters: EMPTY_FILTERS, open: false, version: 0 };
    const p = parseStoredFilters(readStored(FILTERS_KEY));
    return { filters: p.filters, open: p.open, version: 0 };
  });
  const first = useRef(true);
  useEffect(() => {
    if (first.current) {
      first.current = false;
      return;
    }
    if (enabled) writeStored(FILTERS_KEY, serialiseFilters(state.filters, state.open));
  }, [enabled, state.filters, state.open]);
  const toggle = useCallback(<G extends FilterGroup>(group: G, value: FilterValue<G>) => {
    setState((s) => ({ ...s, filters: toggleFilter(s.filters, group, value), version: s.version + 1 }));
  }, []);
  const clear = useCallback(() => setState((s) => ({ ...s, filters: EMPTY_FILTERS, version: s.version + 1 })), []);
  const setOpen = useCallback((open: boolean) => setState((s) => ({ ...s, open })), []);
  if (!enabled) return { filters: EMPTY_FILTERS, open: false, version: 0, toggle: NOOP, clear: NOOP, setOpen: NOOP };
  return { filters: state.filters, open: state.open, version: state.version, toggle, clear, setOpen };
}
