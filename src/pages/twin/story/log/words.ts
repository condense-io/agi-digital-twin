/** Words and icons for the notification surfaces and the log that `story/vocab.ts` does not cover. */
import { ClipboardCheck, Gauge, LayoutDashboard, Smartphone, Wrench, type LucideIcon } from 'lucide-react';
import type { Evidence, LinkHop, NotificationPayload, StoryAction } from '@/story/contracts';

export type NotifyChannel = NotificationPayload['channel'];
export type NotifyAudience = NotificationPayload['audience'];
export const CHANNEL_ORDER: readonly NotifyChannel[] = ['cluster', 'app', 'service-portal', 'fleet-dashboard', 'quality-team'];
export const CHANNEL_WORD: Readonly<Record<NotifyChannel, string>> = { cluster: 'Instrument cluster', app: 'Owner app', 'service-portal': 'Service portal', 'fleet-dashboard': 'Fleet dashboard', 'quality-team': 'Quality team' };
export const CHANNEL_ICON: Readonly<Record<NotifyChannel, LucideIcon>> = { cluster: Gauge, app: Smartphone, 'service-portal': Wrench, 'fleet-dashboard': LayoutDashboard, 'quality-team': ClipboardCheck };
export const AUDIENCE_WORD: Readonly<Record<NotifyAudience, string>> = { driver: 'Driver', owner: 'Owner', technician: 'Technician', 'fleet-operator': 'Fleet operator', 'quality-engineer': 'Quality engineer' };
export const PAYLOAD_WORD: Readonly<Record<LinkHop['payload'], string>> = { telemetry: 'Telemetry', alert: 'Alert', 'freeze-frame': 'Freeze frame', scene: 'Scene', log: 'Log', patch: 'Patch', rulebook: 'Rulebook', command: 'Command', ack: 'Acknowledgement', quarantine: 'Quarantine' };
export const ACTION_STATUS_WORD: Readonly<Record<StoryAction['status'], string>> = { proposed: 'Proposed', 'pending-approval': 'Pending approval', done: 'Done', failed: 'Failed' };
export const DTC_STATUS_WORD: Readonly<Record<Extract<Evidence, { kind: 'dtc' }>['status'], string>> = { pending: 'Pending', confirmed: 'Confirmed', permanent: 'Permanent', cleared: 'Cleared' };
export const FILTER_GROUP_WORD = { category: 'Category', severity: 'Severity', source: 'Source' } as const;
export const PROACTIVE_WORD = 'Proactive alert';
export const SEEK_HINT = 'Seek to 1 s before';
