import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { initialPanel, panelReducer, parsePanelState, type PanelAction, type PanelBounds, type PanelState } from './layout';
import { readStored, writeStored } from './storage';

export interface PanelApi {
  state: PanelState;
  bounds: PanelBounds;
  dispatch: (a: PanelAction) => void;
}

/**
 * State of one docked panel, remembered per viewer under `storageKey` (size and collapsed; maximised is never
 * restored). Writes are debounced so a drag does not hit storage on every pointer move, and flushed on unmount.
 */
export function usePanel(storageKey: string, bounds: PanelBounds, opts: { collapsed?: boolean } = {}): PanelApi {
  const { min, max, initial, rail } = bounds;
  const b = useMemo<PanelBounds>(() => ({ min, max, initial, rail }), [min, max, initial, rail]);
  const startCollapsed = !!opts.collapsed;
  const load = useCallback((key: string) => parsePanelState(readStored(key), b, initialPanel(b, startCollapsed)), [b, startCollapsed]);
  const [state, setState] = useState<PanelState>(() => load(storageKey));
  const [loadedKey, setLoadedKey] = useState(storageKey);
  // another layout class (wide / mid) keeps its own remembered state
  if (loadedKey !== storageKey) {
    setLoadedKey(storageKey);
    setState(load(storageKey));
  }
  const pending = useRef<{ key: string; v: { size: number; collapsed: boolean } } | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => {
    pending.current = { key: loadedKey, v: { size: state.size, collapsed: state.collapsed } };
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => {
      timer.current = null;
      if (pending.current) writeStored(pending.current.key, pending.current.v);
      pending.current = null;
    }, 250);
  }, [state.size, state.collapsed, loadedKey]);
  useEffect(
    () => () => {
      if (timer.current) clearTimeout(timer.current);
      if (pending.current) writeStored(pending.current.key, pending.current.v);
    },
    [],
  );
  const dispatch = useCallback((a: PanelAction) => setState((s) => panelReducer(s, a, b)), [b]);
  return { state, bounds: b, dispatch };
}
