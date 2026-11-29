import { create } from 'zustand';
import type { TellTaleId } from '@/core/contracts';
import { readStored, writeStored } from '@/ui/panels/storage';

/**
 * Vehicle on the twin page: 'q1' = the procedural Q1 compact SUV — the default everywhere (landing and twin, every
 * device). 'concept' = the concept coupé, a detailed third-party glTF loaded on demand from the Vehicle control
 * (or URL model=concept). Both rigs carry the full sensor suite.
 */
export type ModelId = 'q1' | 'concept';

export type Lens = 'physical' | 'twin' | 'both';

/** Sensor dots in the 3D view (user feedback: every channel's dot by default). */
export type DotsMode = 'all' | 'issues' | 'clusters';
export const DOTS_MODES: readonly DotsMode[] = ['all', 'issues', 'clusters'];
export type HealthGroupBy = 'subsystem' | 'lamp';
export const HEALTH_GROUP_BY: readonly HealthGroupBy[] = ['subsystem', 'lamp'];

/** A remembered view choice (validated; anything else falls back to the default). */
function storedChoice<T extends string>(key: string, allowed: readonly T[], fallback: T): T {
  const v = readStored(key);
  return typeof v === 'string' && (allowed as readonly string[]).includes(v) ? (v as T) : fallback;
}
export type ShotName =
  | 'heroFront'
  | 'frontQuarter'
  | 'sideTrack'
  | 'rearQuarter'
  | 'chase'
  | 'topDown'
  | 'wheelLow'
  | 'sensorFocus'
  | 'driverEye';
export type CamPin = 'auto' | 'heroFront' | 'sideTrack' | 'rearQuarter' | 'chase' | 'topDown';
export const PIN_CYCLE: CamPin[] = ['auto', 'heroFront', 'sideTrack', 'rearQuarter', 'chase', 'topDown'];
export type Tier = 'high' | 'medium' | 'low';

export interface CamStatus {
  mode: 'AUTO' | 'MANUAL' | 'LOCKED' | 'PINNED' | 'CABIN';
  shot: ShotName;
  /** seconds until the director resumes after manual control, null when not counting down */
  resumeIn: number | null;
}

interface TwinUi {
  lens: Lens;
  xray: boolean;
  selected: string | null;
  hovered: string | null;
  /** increments each time the user asks to frame a sensor */
  focusSeq: number;
  camPin: CamPin;
  locked: boolean;
  interior: boolean;
  reducedPref: 'system' | 'on' | 'off';
  systemReduced: boolean;
  tier: Tier;
  tierLocked: boolean;
  /** Sticky: true once the tier has ever dropped to Low this session (prevents model flip-flop). */
  lowSeen: boolean;
  drawerOpen: boolean;
  lampFilter: TellTaleId | null;
  /** the lamp whose popover is open: its sensors' hotspots are highlighted, the rest fade */
  lampFocus: TellTaleId | null;
  /** the channel-health table is hovered: in "Issues only" the 3D view still draws the NORMAL dots meanwhile */
  healthHover: boolean;
  /** sensor dots in 3D: every channel (default), only channels with an issue, or the shared cluster markers */
  dots: DotsMode;
  /** channel-health table grouping: by subsystem / device class (default) or by the warning lamp a channel feeds */
  healthGroupBy: HealthGroupBy;
  camStatus: CamStatus;
  carHover: boolean;
  /** explicit choice (the Vehicle control or URL model=); null = the default, the Q1 (see effectiveModel) */
  model: ModelId | null;
  /** the default model for this device (deviceDefaultModel: the Q1 everywhere), used while `model` is null */
  autoModel: ModelId;
  modelStatus: 'ready' | 'loading' | 'error';
  /** single-key keyboard shortcuts on/off (WCAG 2.1.4); session state, mirrored to the URL as keys=0 */
  shortcuts: boolean;
  set: (p: Partial<Omit<TwinUi, 'set' | 'select'>>) => void;
  select: (id: string | null, focus?: boolean) => void;
}

/**
 * The model a device gets by default: the Q1 on every device — one consistent car on the landing and the
 * twin, whatever the device's capabilities. (The signature still takes the device description, so callers
 * and tests can state that it does not matter.)
 */
export function deviceDefaultModel(_env: {
  coarsePointer?: boolean;
  deviceMemory?: number;
  hardwareConcurrency?: number;
  saveData?: boolean;
} = {}): ModelId {
  return _env.saveData ? 'q1' : 'concept';
}

export const useTwinUi = create<TwinUi>()((set, get) => ({
  lens: 'both',
  xray: false,
  selected: null,
  hovered: null,
  focusSeq: 0,
  camPin: 'auto',
  locked: false,
  interior: false,
  reducedPref: 'system',
  systemReduced: false,
  tier: 'high',
  tierLocked: false,
  lowSeen: false,
  drawerOpen: false,
  lampFilter: null,
  lampFocus: null,
  healthHover: false,
  dots: storedChoice('twin.dots', DOTS_MODES, 'all'),
  healthGroupBy: storedChoice('twin.health.groupBy', HEALTH_GROUP_BY, 'subsystem'),
  camStatus: { mode: 'AUTO', shot: 'heroFront', resumeIn: null },
  carHover: false,
  model: null,
  autoModel: deviceDefaultModel(),
  modelStatus: 'ready',
  shortcuts: true,
  // Any update that drops the tier to Low latches `lowSeen`, so the automatic model choice only ever
  // downgrades (detailed → fast) once per session instead of swapping rigs each time the tier oscillates.
  // View preferences (dot mode, health grouping) are remembered per viewer with the panel layout.
  set: (p) => {
    if (p.dots) writeStored('twin.dots', p.dots);
    if (p.healthGroupBy) writeStored('twin.health.groupBy', p.healthGroupBy);
    set(p.tier === 'low' ? { ...p, lowSeen: true } : p);
  },
  select: (id, focus = true) => set({ selected: id, focusSeq: id && focus ? get().focusSeq + 1 : get().focusSeq }),
}));

export const reducedMotion = (s: { reducedPref: TwinUi['reducedPref']; systemReduced: boolean }) =>
  s.reducedPref === 'on' || (s.reducedPref === 'system' && s.systemReduced);

/**
 * The vehicle actually shown: the explicit choice (Vehicle control or URL model=) when made, else the Q1. Without an
 * explicit choice a Low quality tier keeps the Q1 (sticky for the session, so the rig is never rebuilt back and forth).
 */
export const effectiveModel = (s: { model: ModelId | null; autoModel?: ModelId; tier: Tier; lowSeen: boolean }): ModelId =>
  s.model ?? (s.lowSeen || s.tier === 'low' ? 'q1' : (s.autoModel ?? 'concept'));
