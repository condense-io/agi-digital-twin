/**
 * The six Edge–Cloud categories (REQUIREMENTS §"The 6 categories"): display metadata only. The scenarios themselves live in
 * src/features/<category>/ (one folder each).
 */
import type { CategoryId } from './contracts';

export interface CategoryMeta {
  id: CategoryId;
  /** 1–6, the order used everywhere (launcher, picker, filters) */
  order: number;
  /** sentence case, at most 24 characters */
  name: string;
  /** chip text, at most 12 characters */
  short: string;
  /** at most 140 characters */
  pitch: string;
  /** what the in-vehicle edge model does in this category */
  edge: string;
  /** what the cloud model does in this category */
  cloud: string;
}

export const CATEGORY_META: Readonly<Record<CategoryId, CategoryMeta>> = {
  rca: {
    id: 'rca',
    order: 1,
    name: 'Root-cause analysis',
    short: 'RCA',
    pitch: 'A freeze frame and 1–2 h of history ranked into likely causes, then fixed at the edge, by a service call or with an in-car notice.',
    edge: 'Reads DTCs, CAN signals and rules; acts on the vehicle itself.',
    cloud: 'Ranks causes across similar vehicles and feeds quality engineering.',
  },
  ecosystem: {
    id: 'ecosystem',
    order: 2,
    name: 'Ecosystem optimisation',
    short: 'Ecosystem',
    pitch: 'Fleet responses to grid, road and service-network failures, so no vehicle is stranded and the most urgent repairs go first.',
    edge: 'Reports state of charge, position and DTCs; follows new routes.',
    cloud: 'Optimises charging, routing, repair triage and warranty forecasts.',
  },
  'digital-twin': {
    id: 'digital-twin',
    order: 3,
    name: 'Digital twin',
    short: 'Twin',
    pitch: 'A physics model per vehicle: drive-cycle optimisation, fatigue prediction and regional calibration, compared before and after.',
    edge: 'Streams drive cycles, loads and road roughness.',
    cloud: 'Runs the physics twin, predicts wear and tunes calibrations.',
  },
  security: {
    id: 'security',
    order: 4,
    name: 'Security',
    short: 'Security',
    pitch: 'Edge intrusion detection over a signed, hash-chained link; the cloud traces, correlates, builds and signs the fix.',
    edge: 'Rule-based intrusion detection on CAN and logs; isolates locally.',
    cloud: 'Traces and correlates attacks, builds and signs patches.',
  },
  ota: {
    id: 'ota',
    order: 5,
    name: 'OTA and consent',
    short: 'OTA',
    pitch: 'Staged rollouts inside guard ranges, virtual testing on twins, targeted recalls and rollback.',
    edge: 'Installs signed updates with consent; reports post-update health.',
    cloud: 'Stages the rollout, watches guard ranges, halts and rolls back.',
  },
  notification: {
    id: 'notification',
    order: 6,
    name: 'Notification',
    short: 'Notify',
    pitch: 'End-of-line baseline, remote diagnostics and proactive alerts to the cluster, the owner app and the service centre.',
    edge: 'Raises cluster alerts and stores the critical scene.',
    cloud: 'Pushes owner and service-centre notices before a breakdown.',
  },
};

export const CATEGORIES_IN_ORDER: readonly CategoryMeta[] = Object.values(CATEGORY_META).sort((a, b) => a.order - b.order);
