/**
 * Words, glyph shapes and colours for the fleet map (every category's FleetTrack). A colour always comes with a
 * glyph shape and a word. Colours are semantic tokens only (src/ui/tokens.ts).
 */
import type { FleetMap, FleetStatus } from '@/story/contracts';
import { TOKENS } from '@/ui/tokens';

export type GlyphShape =
  | 'dot'
  | 'ring'
  | 'half'
  | 'triangle'
  | 'triangle-down'
  | 'cross'
  | 'bolt'
  | 'arrow'
  | 'square'
  | 'square-hollow'
  | 'diamond'
  | 'diamond-hollow'
  | 'pause'
  | 'slash-ring';

export interface StatusMeta {
  word: string;
  shape: GlyphShape;
  color: string;
  /** sort weight: higher needs more attention */
  rank: number;
  /** contribution to a region's "needs attention" share (0, 0.5 or 1) */
  attention: 0 | 0.5 | 1;
}

export const FLEET_STATUS_META: Readonly<Record<FleetStatus, StatusMeta>> = {
  ok: { word: 'Normal', shape: 'dot', color: TOKENS.state.NORMAL, rank: 0, attention: 0 },
  watch: { word: 'Watch', shape: 'ring', color: TOKENS.state.PENDING, rank: 4, attention: 0.5 },
  low: { word: 'Low charge', shape: 'half', color: TOKENS.state.PENDING, rank: 6, attention: 0.5 },
  critical: { word: 'Critical', shape: 'triangle', color: TOKENS.state.ALARM, rank: 8, attention: 1 },
  stranded: { word: 'Stranded', shape: 'cross', color: TOKENS.state.ALARM, rank: 9, attention: 1 },
  charging: { word: 'Charging', shape: 'bolt', color: TOKENS.state.NORMAL, rank: 2, attention: 0 },
  rerouted: { word: 'Re-routed', shape: 'arrow', color: TOKENS.accent, rank: 3, attention: 0 },
  queued: { word: 'Queued', shape: 'square-hollow', color: TOKENS.state.PENDING, rank: 5, attention: 0.5 },
  'in-service': { word: 'In service', shape: 'square', color: TOKENS.accent, rank: 3, attention: 0 },
  updated: { word: 'Updated', shape: 'diamond', color: TOKENS.state.NORMAL, rank: 1, attention: 0 },
  failed: { word: 'Failed', shape: 'triangle-down', color: TOKENS.state.ALARM, rank: 8, attention: 1 },
  'rolled-back': { word: 'Rolled back', shape: 'diamond-hollow', color: TOKENS.state.STALE, rank: 4, attention: 0.5 },
  held: { word: 'Held', shape: 'pause', color: TOKENS.textMid, rank: 5, attention: 0.5 },
  isolated: { word: 'Isolated', shape: 'slash-ring', color: TOKENS.state.ALARM, rank: 7, attention: 1 },
};

/** Legend order; also the status code (index) used in typed arrays. */
export const FLEET_STATUSES: readonly FleetStatus[] = ['ok', 'watch', 'low', 'critical', 'stranded', 'rerouted', 'queued', 'charging', 'in-service', 'held', 'updated', 'failed', 'rolled-back', 'isolated'];
export const STATUS_CODE: Readonly<Record<FleetStatus, number>> = Object.fromEntries(FLEET_STATUSES.map((s, i) => [s, i])) as Record<FleetStatus, number>;

export type SiteState = 'online' | 'offline' | 'busy' | 'closed';
export const SITE_STATE_META: Readonly<Record<SiteState, { word: string; shape: GlyphShape; color: string }>> = {
  online: { word: 'Online', shape: 'dot', color: TOKENS.state.NORMAL },
  busy: { word: 'Busy', shape: 'half', color: TOKENS.state.PENDING },
  offline: { word: 'Offline', shape: 'cross', color: TOKENS.state.ALARM },
  closed: { word: 'Closed', shape: 'slash-ring', color: TOKENS.state.ALARM },
};

export type SiteKind = FleetMap['sites'][number]['kind'];
export const SITE_KIND_WORD: Readonly<Record<SiteKind, string>> = {
  charger: 'Charging site',
  'service-centre': 'Service centre',
  factory: 'Factory',
  depot: 'Depot',
  incident: 'Incident',
};
/** An incident site in state 'online' is inactive: it is not drawn and reads "Clear" in the list. */
export const isActiveSite = (kind: SiteKind, state: SiteState): boolean => kind !== 'incident' || state !== 'online';
export const siteStateWord = (kind: SiteKind, state: SiteState): string => (isActiveSite(kind, state) ? SITE_STATE_META[state].word : 'Clear');

export type RegionTone = 'high' | 'elevated' | 'low' | 'none';
export const REGION_TONE_META: Readonly<Record<RegionTone, { word: string; stroke: string; fill: string }>> = {
  high: { word: 'High', stroke: TOKENS.state.ALARM, fill: TOKENS.stateSubtle.ALARM },
  elevated: { word: 'Elevated', stroke: TOKENS.state.PENDING, fill: TOKENS.stateSubtle.PENDING },
  low: { word: 'Low', stroke: TOKENS.state.NORMAL, fill: TOKENS.stateSubtle.NORMAL },
  none: { word: 'No vehicles', stroke: TOKENS.lineStrong, fill: 'none' },
};
/** Share of vehicles needing attention (attention-weighted) → tone. */
export const regionTone = (share: number | null): RegionTone => (share === null ? 'none' : share >= 0.25 ? 'high' : share >= 0.1 ? 'elevated' : 'low');

/** "18.0 %" for a state of charge 0–1 (no-break space), or "—". */
export const socText = (soc: number | undefined): string => (soc === undefined || !Number.isFinite(soc) ? '—' : `${(soc * 100).toFixed(1)} %`);
