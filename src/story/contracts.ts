/**
 * Edge–Cloud story engine: shared contracts.
 * Category scenario code consumes these types. DOM-free and three-free (runs in Node tests).
 *
 * Time is story seconds from 0, on the same clock as the base drive (SimController.time). A story is compiled
 * once per (story, seed) into a StoryTimeline: plain, JSON-serialisable data that the player queries at any t.
 */
import type { FaultSpec, Health, TellTaleId, TellTaleState } from '@/core/contracts';
import type { Rng } from '@/core/rng';

// ───────────────────────────── ids ─────────────────────────────

export type CategoryId = 'rca' | 'ecosystem' | 'digital-twin' | 'security' | 'ota' | 'notification';
export const CATEGORY_IDS: readonly CategoryId[] = ['rca', 'ecosystem', 'digital-twin', 'security', 'ota', 'notification'] as const;

/** `<category>.<kebab-slug>`, for example `rca.bms-thermal`. Stable: URLs and SceneRecords store it. */
export type StoryId = `${CategoryId}.${string}`;

/** A diagnostic trouble code (SAE J2012 form, for example `P0A80`); must exist in the DTC catalogue. */
export type DtcCode = string;

/** Base drives a story can run on (src/story/drives.ts maps them to vehicle scenarios). */
export type DriveKey = 'city' | 'city-hot' | 'traffic' | 'test-lane' | 'parking';

/** What fills the stage by default: the 3D vehicle or the fleet map. */
export type StageView = 'vehicle' | 'fleet';

/** Physical parts the story can point at (catalogue + 3D anchors in src/story/parts.ts). */
export type PartId =
  | 'hv-battery'
  | 'battery-module-5'
  | 'battery-enclosure'
  | 'bms-controller'
  | 'contactor-positive'
  | 'contactor-negative'
  | 'battery-coolant-pump'
  | 'battery-coolant-loop'
  | 'radiator'
  | 'inverter'
  | 'drive-motor'
  | 'motor-mount'
  | 'drive-coolant-pump'
  | 'dcdc-converter'
  | 'lv-battery'
  | 'onboard-charger'
  | 'charge-port'
  | 'obd-port'
  | 'central-gateway'
  | 'tcu'
  | 'front-camera'
  | 'front-radar'
  | 'instrument-cluster'
  | 'hvac'
  | 'brake-system'
  | 'suspension-fl'
  | 'suspension-fr'
  | 'suspension-rl'
  | 'suspension-rr';

// ───────────────────────────── events ─────────────────────────────

export type EventSeverity = 'info' | 'advisory' | 'warning' | 'critical';
export const EVENT_SEVERITIES: readonly EventSeverity[] = ['info', 'advisory', 'warning', 'critical'] as const;

/** Who produced the event. Lanes: vehicle, edge and driver sit in the Edge lane; cloud and service in the Cloud lane. */
export type EventSource = 'vehicle' | 'edge' | 'cloud' | 'driver' | 'service';
export const EVENT_SOURCES: readonly EventSource[] = ['vehicle', 'edge', 'cloud', 'driver', 'service'] as const;
export type Lane = 'edge' | 'cloud';
export const LANE_OF: Readonly<Record<EventSource, Lane>> = { vehicle: 'edge', edge: 'edge', driver: 'edge', cloud: 'cloud', service: 'cloud' };

export type StoryEventKind =
  /** a signal, CAN frame or context fact was observed */
  | 'observation'
  /** a rule fired or an anomaly was detected */
  | 'detection'
  /** a DTC was set or a cause was identified */
  | 'diagnosis'
  /** a local action was taken (derate, isolate, block) */
  | 'mitigation'
  /** handed upstream (edge to cloud, cloud to service centre or quality team) */
  | 'escalation'
  /** a cloud or human decision (approve, halt, reroute) */
  | 'decision'
  /** a patch, OTA release or rulebook was pushed down */
  | 'deployment'
  /** a message to a person (driver, owner, technician, quality team) */
  | 'notification'
  /** the issue is resolved or closed */
  | 'resolution'
  /** feedback learning: a rule tuned or a model updated */
  | 'learning';

/** Pipeline stage chips in each lane (the Edge–Cloud dock lights the stage of the latest event). */
export type EdgeStage = 'can' | 'rules' | 'dtc' | 'mitigation' | 'notify';
export type CloudStage = 'twin' | 'analytics' | 'security' | 'ota' | 'service';
export const EDGE_STAGES: readonly EdgeStage[] = ['can', 'rules', 'dtc', 'mitigation', 'notify'] as const;
export const CLOUD_STAGES: readonly CloudStage[] = ['twin', 'analytics', 'security', 'ota', 'service'] as const;

export type Evidence =
  | { kind: 'signal'; channel: string; label: string; value: number; unit: string; limit?: number }
  | { kind: 'dtc'; code: DtcCode; status: 'pending' | 'confirmed' | 'permanent' | 'cleared' }
  | { kind: 'can'; frameId: string; bus: CanBus; note: string }
  | { kind: 'log'; source: string; line: string }
  | { kind: 'fleet'; metric: string; value: number; unit: string }
  | { kind: 'hash'; label: string; value: string }
  | { kind: 'note'; text: string };

export interface StoryAction {
  id: string;
  /** Verb-first, sentence case, at most 40 characters: "Derate motor current to 60 %". */
  label: string;
  by: EventSource;
  kind: 'derate' | 'cool' | 'isolate' | 'block' | 'restore' | 'patch' | 'rollback' | 'reroute' | 'schedule' | 'notify' | 'record' | 'learn' | 'halt' | 'approve' | 'recall' | 'tune' | 'other';
  status: 'proposed' | 'pending-approval' | 'done' | 'failed';
}

/** An event that crosses the secured edge↔cloud link (always committed to the ledger). */
export interface LinkHop {
  /** up = edge → cloud, down = cloud → edge */
  dir: 'up' | 'down';
  payload: 'telemetry' | 'alert' | 'freeze-frame' | 'scene' | 'log' | 'patch' | 'rulebook' | 'command' | 'ack' | 'quarantine';
  /** simulated size on the wire */
  bytes: number;
  /** simulated one-way latency */
  latencyMs: number;
  /** the link refused it (for example a quarantined file that must not reach the cloud) */
  blocked?: boolean;
}

export interface NotificationPayload {
  channel: 'cluster' | 'app' | 'service-portal' | 'fleet-dashboard' | 'quality-team';
  audience: 'driver' | 'owner' | 'technician' | 'fleet-operator' | 'quality-engineer';
  /** at most 48 characters */
  title: string;
  /** at most 160 characters */
  body: string;
}

/** Ask the twin page to store a SceneRecord when the playhead crosses this event (edge auto-capture). */
export interface SceneCapture {
  label: string;
  /** stored window ending at the event, s (default SCENE_WINDOW_S) */
  windowS?: number;
}

/** Manual intervention: playback pauses at this event until a person approves it (no branching). */
export interface ApprovalGate {
  id: string;
  /** what is approved, at most 64 characters: "Deploy signed patch to all vehicles" */
  label: string;
  /** who approves, for example "Quality engineer" */
  approver: string;
}

export interface StoryEvent {
  /** `${storyId}#${seq}` */
  id: string;
  /** author key (unique within the story), used by causedBy */
  key?: string;
  /** chronological index, 0-based */
  seq: number;
  t: number;
  category: CategoryId;
  severity: EventSeverity;
  source: EventSource;
  kind: StoryEventKind;
  stage?: EdgeStage | CloudStage;
  /** event-log line, at most 64 characters, sentence case, no full stop */
  title: string;
  /** second line, at most 160 characters */
  detail?: string;
  dtc?: readonly DtcCode[];
  /** channel ids involved (SensorReading ids or battery fields) */
  channels?: readonly string[];
  part?: PartId;
  evidence?: readonly Evidence[];
  actions?: readonly StoryAction[];
  /** the edge or cloud rule that fired (must exist in the rulebook at that time for edge rules) */
  rule?: { id: string; version: number };
  /** event ids this one follows from (backtracking: effect → cause) */
  causedBy?: readonly string[];
  link?: LinkHop;
  /** set by the compiler when the event is committed to the ledger */
  ledger?: { index: number; hash: string };
  rulebook?: RulebookChange;
  notify?: NotificationPayload;
  capture?: SceneCapture;
  gate?: ApprovalGate;
}

/** What an author passes to `s.event(t, …)`; the compiler fills id, seq, t, category, ledger and resolves causedBy keys. */
export type StoryEventInput = Omit<StoryEvent, 'id' | 'seq' | 't' | 'category' | 'ledger' | 'causedBy'> & {
  category?: CategoryId;
  /** keys of earlier or later events in the same story */
  causedBy?: readonly string[];
  /** commit to the ledger even without a link hop (security-relevant local events) */
  commit?: boolean;
};

/** A chapter of the storyline (the left panel lists them; the dock and transport mark them). */
export interface StoryStep {
  id: string;
  t: number;
  /** at most 40 characters */
  title: string;
  /** at most 140 characters */
  detail: string;
  lane: 'edge' | 'cloud' | 'link' | 'driver' | 'service';
}

// ───────────────────────────── ledger ─────────────────────────────

export interface LedgerBlock {
  /** 0 = genesis (session opened) */
  index: number;
  t: number;
  eventId: string | null;
  dir: 'up' | 'down' | 'none';
  payload: LinkHop['payload'] | 'session' | 'local';
  /** sha256 (hex) of the canonical event payload */
  payloadHash: string;
  /** previous block's hash (64 zeros for genesis) */
  prevHash: string;
  /** sha256(index|t|eventId|payloadHash|prevHash) */
  hash: string;
  /** key id that signed the block */
  signer: string;
  /** SIMULATED signature: sha256(signer|hash). Never real key material. */
  signature: string;
}

/** Key metadata shown in the UI (simulated; no key material exists anywhere in the app). */
export interface LedgerKeyInfo {
  id: string;
  owner: 'edge' | 'cloud';
  algorithm: 'ECDSA P-256' | 'Ed25519';
  storage: 'HSM' | 'Secure element' | 'Cloud KMS';
  /** colon-separated hex pairs, derived from the key id */
  fingerprint: string;
  rotatedAt: string;
}

// ───────────────────────────── rulebook ─────────────────────────────

export interface EdgeRule {
  /** `E-<AREA>-<NN>` for edge rules (C- for cloud-side rules shown in events only) */
  id: string;
  /** revision of this rule, 1-based */
  version: number;
  /** at most 64 characters */
  title: string;
  scope: 'signal' | 'can' | 'log' | 'fleet';
  channels?: readonly string[];
  /** human-readable condition: "Module 5 temperature > 95 °C for 5 s" */
  condition: string;
  threshold?: { channel: string; op: '>' | '>=' | '<' | '<=' | 'outside'; value: number; unit: string; forS?: number };
  dtc?: DtcCode;
  /** what the edge does locally */
  action: string;
  severity: EventSeverity;
  origin: 'factory' | 'cloud' | 'learned';
}

export interface Rulebook {
  /** semver, for example "4.2.0" */
  version: string;
  rules: readonly EdgeRule[];
}

/** Carried by a 'deployment' or 'learning' event; the rulebook changes at that event's time. */
export interface RulebookChange {
  /** the new rulebook version */
  version: string;
  add?: readonly EdgeRule[];
  update?: readonly EdgeRule[];
  remove?: readonly string[];
  reason: string;
}

// ───────────────────────────── signals, health, lamps, effects ─────────────────────────────

export type BatteryField = 'battery.soc' | 'battery.packV' | 'battery.packA' | 'battery.powerKw' | 'battery.tMaxC';
export const BATTERY_FIELDS: readonly BatteryField[] = ['battery.soc', 'battery.packV', 'battery.packA', 'battery.powerKw', 'battery.tMaxC'] as const;

/** An exposed sensor id (src/core/sensors.ts SENSOR_IDS) or a battery field of TwinFrame. Display units. */
export type StoryChannel = string;

/**
 * How a track combines with the base drive's value: set = replace, offset = add, cap = min(base, v), floor = max(base, v).
 * truth: 'process' = the vehicle really does it (twin estimate follows, residual 0, diagnosis Process);
 *        'sensor'  = only the measurement is wrong (twin estimate stays, residual = measured − estimate).
 */
export type TrackMode = 'set' | 'offset' | 'cap' | 'floor';
export interface SignalTrack {
  channel: StoryChannel;
  mode: TrackMode;
  truth: 'process' | 'sensor';
  /** [t, value] keys, sorted by t; linear between keys; inactive before the first key */
  keys: readonly (readonly [number, number])[];
  /** the track stops overriding at this time (the base value resumes) */
  until?: number;
}

/** Step function: from `t`, the channel shows `health` (null = the base drive's own health). */
export interface HealthSpan {
  t: number;
  health: Health | null;
  diagnosis?: 'SENSOR' | 'PROCESS' | 'AMBIGUOUS';
  virtual?: boolean;
}
export interface HealthTrack {
  channel: string;
  spans: readonly HealthSpan[];
}

/** Step function: from `t`, the lamp shows `state` (null = the base drive's own state). */
export interface LampSpan {
  t: number;
  state: TellTaleState | null;
}
export interface LampTrack {
  lamp: TellTaleId;
  spans: readonly LampSpan[];
}

export type EffectTone = 'alarm' | 'warning' | 'info' | 'ok';
/** 3D and AR effects on the car (rendered by src/three/twin/effects.ts). */
export type EffectSpec =
  | { kind: 'part-highlight'; part: PartId; tone: EffectTone; label?: string }
  | { kind: 'part-isolated'; part: PartId; label?: string }
  | { kind: 'dial-warning'; tone: EffectTone; title: string; detail?: string; dtc?: DtcCode; lamp?: TellTaleId }
  | { kind: 'flow'; from: PartId; to: PartId; tone: EffectTone; label?: string }
  | { kind: 'ar-callout'; part: PartId; tone: EffectTone; title: string; detail?: string };
export interface EffectSpan {
  id: string;
  fromS: number;
  toS: number;
  effect: EffectSpec;
}

// ───────────────────────────── category payloads ─────────────────────────────

export type IssueType = 'quality' | 'performance' | 'reliability';
/** The three RCA resolution paths (REQUIREMENTS §1). */
export type ResolutionPath = 'edge-self-fix' | 'service-call' | 'in-car-notification';
export const RESOLUTION_PATHS: readonly ResolutionPath[] = ['edge-self-fix', 'service-call', 'in-car-notification'] as const;

export interface RankedCause {
  id: string;
  title: string;
  /** 0–1; causes are sorted by probability, descending */
  probability: number;
  part?: PartId;
  dtc?: DtcCode;
  ruleId?: string;
  evidence: readonly Evidence[];
}

export interface EcoTip {
  id: string;
  title: string;
  detail: string;
  /** measured range gain for this driver, km */
  rangeGainKm: number;
}

export interface RcaResult {
  /** when the result is revealed (story s) */
  t: number;
  issueType: IssueType;
  dtc: readonly DtcCode[];
  freezeFrame: { t: number; values: readonly { channel: string; label: string; value: number; unit: string }[] };
  /** history analysed, s (3600–7200: "1–2 h") */
  historyS: number;
  /** condensed history: [seconds before the freeze frame (negative), value] */
  history?: readonly { channel: string; label: string; unit: string; points: readonly (readonly [number, number])[] }[];
  causes: readonly RankedCause[];
  resolution: ResolutionPath;
  actions: readonly StoryAction[];
  ecoTips?: readonly EcoTip[];
  cloudCase?: { id: string; similarVehicles: number; note: string };
}

export interface FleetMap {
  widthKm: number;
  heightKm: number;
  roads: readonly { id: string; label: string; kind: 'highway' | 'mountain' | 'urban'; points: readonly (readonly [number, number])[] }[];
  sites: readonly { id: string; kind: 'charger' | 'service-centre' | 'factory' | 'depot' | 'incident'; label: string; x: number; y: number; capacity?: number }[];
  regions?: readonly { id: string; label: string; climate?: string; x: number; y: number; w: number; h: number }[];
  /** 'streets': the geometry is real (Bengaluru-anchored), so draw OpenStreetMap under it; default satellite */
  basemap?: 'streets';
}
export type FleetStatus =
  | 'ok'
  | 'watch'
  | 'low'
  | 'critical'
  | 'stranded'
  | 'charging'
  | 'rerouted'
  | 'queued'
  | 'in-service'
  | 'updated'
  | 'failed'
  | 'rolled-back'
  | 'held'
  | 'isolated';
export interface FleetVehicle {
  id: string;
  label: string;
  /** cohort, region or batch */
  group?: string;
  /** the vehicle shown in 3D */
  focus?: boolean;
}
export interface FleetVehicleState {
  /** km on the map plane */
  x: number;
  y: number;
  /** 0–1 */
  soc?: number;
  status: FleetStatus;
  note?: string;
}
export interface FleetFrame {
  t: number;
  /** same order as FleetTrack.vehicles */
  vehicles: readonly FleetVehicleState[];
  sites?: Readonly<Record<string, 'online' | 'offline' | 'busy' | 'closed'>>;
}
export interface FleetTrack {
  title: string;
  map: FleetMap;
  vehicles: readonly FleetVehicle[];
  /** key frames, sorted by t (the view interpolates positions and holds statuses) */
  frames: readonly FleetFrame[];
  kpiDefs?: readonly { id: string; label: string; unit: string }[];
  kpis?: readonly { t: number; values: Readonly<Record<string, number>> }[];
}

export type CanBus = 'powertrain' | 'chassis' | 'body' | 'diagnostic' | 'infotainment' | 'charging';
export type CanFlag = 'ok' | 'unknown-id' | 'unknown-source' | 'diag-while-driving' | 'error-frame' | 'spoofed' | 'blocked' | 'protocol-violation';
export interface CanNode {
  id: string;
  label: string;
  bus: CanBus;
  part?: PartId;
  trusted: boolean;
}
export interface CanFrameRecord {
  t: number;
  bus: CanBus;
  /** 11-bit identifier */
  canId: number;
  /** CanNode id, or 'unknown' */
  src: string;
  dlc: number;
  /** hex bytes, space separated */
  data: string;
  flag: CanFlag;
  note?: string;
}
export interface CanMetrics {
  t: number;
  busLoadPct: number;
  errorFramesPerS: number;
  unknownIdsPerS: number;
  diagRequestsPerS: number;
  fingerprints?: Readonly<Record<string, { clockSkewPpm: number; voltageMv: number }>>;
}
export interface CanTrace {
  nodes: readonly CanNode[];
  /** sampled frames, sorted by t (not every frame on the bus) */
  frames: readonly CanFrameRecord[];
  /** key frames, sorted by t */
  metrics: readonly CanMetrics[];
}

export interface OtaCohortMetrics {
  installed: number;
  failed: number;
  rolledBack: number;
  regenLossPer10k: number;
  falseWarnPer10k: number;
}
export interface OtaRollout {
  release: { id: string; component: string; fromVersion: string; toVersion: string; sizeMb: number; signer: string };
  population: number;
  consent: { required: boolean; optInPct: number };
  /** guard ranges: a cohort above `limit` halts the rollout */
  guards: readonly { id: string; label: string; metric: keyof OtaCohortMetrics; limit: number; unit: string }[];
  stages: readonly { id: string; label: string; share: number; startS: number }[];
  /** key frames, sorted by t */
  series: readonly { t: number; cohorts: Readonly<Record<string, OtaCohortMetrics>>; control: OtaCohortMetrics }[];
}

export interface TwinStudy {
  kind: 'drive-cycle' | 'fatigue' | 'calibration' | 'virtual-test' | 'baseline';
  title: string;
  context: readonly { label: string; value: string }[];
  metrics: readonly { id: string; label: string; unit: string; before: number; after: number; better: 'lower' | 'higher' }[];
  /** [x, before, after] */
  series?: readonly { id: string; label: string; unit: string; points: readonly (readonly [number, number, number])[] }[];
  regions?: readonly { id: string; label: string; climate: string; settings: readonly { label: string; global: string; tuned: string }[] }[];
  wear?: readonly { part: PartId; label: string; damagePct: number; remainingKm: number }[];
}

/** Cross-category data a story carries. Category-only data may instead live in the category's own folder. */
export interface StoryPayload {
  rca?: RcaResult;
  fleet?: FleetTrack;
  can?: CanTrace;
  ota?: OtaRollout;
  study?: TwinStudy;
}

// ───────────────────────────── definitions and timelines ─────────────────────────────

export interface TrackBuilder {
  /** a key: value v at time t (linear between keys) */
  at(t: number, v: number): TrackBuilder;
  /** keys v0 at t0 and v1 at t1 */
  ramp(t0: number, t1: number, v0: number, v1: number): TrackBuilder;
  /** keys v at t0 and at t1 */
  hold(t0: number, t1: number, v: number): TrackBuilder;
  /** stop overriding at t (the base value resumes) */
  end(t: number): TrackBuilder;
}

/** The deterministic authoring API handed to StoryDef.compose. Use only `rng()` for randomness. */
export interface StoryComposer {
  readonly storyId: StoryId;
  readonly category: CategoryId;
  readonly seed: number;
  readonly durationS: number;
  /** a named, seeded stream: the same (seed, name) always gives the same numbers */
  rng(stream: string): Rng;
  step(t: number, step: Omit<StoryStep, 't'>): void;
  /** returns the event key (the given one, or a generated `e<n>`) */
  event(t: number, e: StoryEventInput): string;
  /** one track per channel: calling it again returns the same builder */
  signal(channel: StoryChannel, opts?: { mode?: TrackMode; truth?: 'process' | 'sensor' }): TrackBuilder;
  health(channel: string, spans: readonly HealthSpan[]): void;
  lamp(lamp: TellTaleId, spans: readonly LampSpan[]): void;
  effect(fromS: number, toS: number, effect: EffectSpec): void;
  payload<K extends keyof StoryPayload>(key: K, value: NonNullable<StoryPayload[K]>): void;
}

export interface StoryDef {
  id: StoryId;
  /** bump when the storyline changes (SceneRecords remember it) */
  version: number;
  category: CategoryId;
  /** at most 40 characters */
  title: string;
  /** at most 140 characters */
  summary: string;
  description: string;
  drive: DriveKey;
  /** at most the drive's duration */
  durationS: number;
  stage: StageView;
  /** primary first */
  resolution?: readonly ResolutionPath[];
  dtc?: readonly DtcCode[];
  parts?: readonly PartId[];
  /** extra factory rules this story's vehicle ships with (added to BASE_RULEBOOK at t = 0) */
  rules?: readonly EdgeRule[];
  compose(s: StoryComposer): void;
}

export interface CategoryModule {
  id: CategoryId;
  /** display order; the first one is the category's flagship */
  scenarios: readonly StoryDef[];
}

export interface StoryTimeline {
  storyId: StoryId;
  version: number;
  seed: number;
  category: CategoryId;
  drive: DriveKey;
  durationS: number;
  /** the simulated vehicle's id for this (story, seed), for example "Q1-4821" */
  vehicleId: string;
  steps: readonly StoryStep[];
  /** sorted by t, then authoring order */
  events: readonly StoryEvent[];
  signals: readonly SignalTrack[];
  health: readonly HealthTrack[];
  lamps: readonly LampTrack[];
  /** sorted by fromS */
  effects: readonly EffectSpan[];
  /** genesis first, then one block per committed event in event order */
  ledger: readonly LedgerBlock[];
  keys: readonly LedgerKeyInfo[];
  rulebook: { initial: Rulebook; changes: readonly { t: number; eventId: string; version: string; change: RulebookChange }[] };
  payload: StoryPayload;
}

// ───────────────────────────── scene records ─────────────────────────────

/**
 * "Store the last 30 min" (simulated as SCENE_WINDOW_S): a deterministic re-simulation record. Replaying it
 * (load scenario + seed, inject faults, play the window) reproduces the scene exactly.
 */
export interface SceneRecord {
  v: 1;
  id: string;
  /** story = a StoryId; drive = a legacy vehicle scenario id (the old /twin catalogue) */
  kind: 'story' | 'drive';
  scenario: string;
  /** StoryDef.version when stored (story kind) */
  version?: number;
  seed: number;
  faults: readonly FaultSpec[];
  window: { fromS: number; toS: number };
  /** at most 60 characters */
  label: string;
  /** ISO 8601 */
  createdAt: string;
  origin: 'customer' | 'edge' | 'seeded';
  category?: CategoryId;
  dtc?: readonly DtcCode[];
}

export type SceneInput = Omit<SceneRecord, 'v' | 'id' | 'createdAt'> & { id?: string; createdAt?: string };

export interface SceneStore {
  /** newest first: stored records, then the seeded legacy scenes */
  list(): readonly SceneRecord[];
  get(id: string): SceneRecord | null;
  /** null when the input is invalid; an existing id is replaced; without storage it lives in memory this session */
  save(input: SceneInput): SceneRecord | null;
  remove(id: string): boolean;
  subscribe(fn: () => void): () => void;
}

// ───────────────────────────── DTC catalogue ─────────────────────────────

export type DtcSeverity = 'critical' | 'high' | 'medium' | 'low';
export type DtcSystem = 'powertrain' | 'chassis' | 'body' | 'network';
export type Drivability = 'no-start' | 'no-drive' | 'limp-home' | 'reduced' | 'normal';
/** Which part simulation the DTC library plays for a code (implemented in src/pages/dtc/sims). */
export type DtcSimHook = 'cell-imbalance' | 'contactor-weld' | 'coolant-loop' | 'dcdc-output' | 'bus-silence' | 'pack-thermal' | 'pack-ageing' | 'lv-sag' | 'tcu-link';

export interface DtcEntry {
  code: DtcCode;
  /** SAE-style title, sentence case */
  title: string;
  system: DtcSystem;
  subsystem: 'hv-battery' | 'hv-contactor' | 'thermal' | 'inverter-cooling' | 'dcdc' | 'low-voltage' | 'bms-comms' | 'telematics';
  severity: DtcSeverity;
  /** safety-relevant: triage puts it first (REQUIREMENTS §2.3) */
  safety: boolean;
  drivability: Drivability;
  /** one of the six codes the product owner listed */
  ownerProvided: boolean;
  /** at most 100 characters */
  summary: string;
  description: string;
  symptoms: readonly string[];
  /** typical root causes, likelihood 0–1, descending */
  causes: readonly { text: string; likelihood: number }[];
  part: PartId;
  /** SENSOR_ANCHORS key the camera and hotspots use to frame the part */
  anchor: string;
  signals: readonly string[];
  lamps: readonly TellTaleId[];
  /** BASE_RULEBOOK rule ids that detect or handle the code */
  rules: readonly string[];
  /** resolution paths in the order the edge tries them */
  resolution: readonly { path: ResolutionPath; text: string }[];
  partsToPrepare: readonly string[];
  labourH: number;
  /** generic industry context (never a manufacturer name) */
  industryNote?: string;
  related?: readonly DtcCode[];
  simHook: DtcSimHook;
}
