/** Words, glyphs and tone classes for the Edge–Cloud dock and the security detail panel (one vocabulary). */
import type { EdgeRule, LedgerBlock, LedgerKeyInfo, LinkHop } from '@/story/contracts';
import type { RowStatus } from './model';

export const PAYLOAD_WORD: Readonly<Record<LedgerBlock['payload'], string>> = {
  telemetry: 'Telemetry summary',
  alert: 'Alert',
  'freeze-frame': 'Freeze frame',
  scene: 'Scene recording',
  log: 'Log bundle',
  patch: 'Signed patch',
  rulebook: 'Rulebook update',
  command: 'Command',
  ack: 'Receipt',
  quarantine: 'Quarantined file',
  session: 'Session opened',
  local: 'Local record',
};

/** Packet pill labels (one word where possible). */
export const PAYLOAD_SHORT: Readonly<Record<LinkHop['payload'], string>> = {
  telemetry: 'Telemetry',
  alert: 'Alert',
  'freeze-frame': 'Freeze frame',
  scene: 'Scene',
  log: 'Log',
  patch: 'Patch',
  rulebook: 'Rulebook',
  command: 'Command',
  ack: 'Receipt',
  quarantine: 'File',
};

/** The link is drawn edge (left) to cloud (right): uplinks point right, downlinks left. */
export const DIR_GLYPH: Readonly<Record<LedgerBlock['dir'], string>> = { up: '→', down: '←', none: '•' };
export const DIR_WORD: Readonly<Record<LedgerBlock['dir'], string>> = { up: 'Uplink', down: 'Downlink', none: 'Local' };
export const KEY_OWNER_WORD: Readonly<Record<LedgerKeyInfo['owner'], string>> = { edge: 'Vehicle HSM key', cloud: 'Cloud signing key' };
export const KEY_OWNER_SHORT: Readonly<Record<LedgerKeyInfo['owner'], string>> = { edge: 'Vehicle key', cloud: 'Cloud key' };
export const ORIGIN_WORD: Readonly<Record<EdgeRule['origin'], string>> = { factory: 'Factory', cloud: 'Cloud push', learned: 'Learned' };
export const ROW_STATUS_WORD: Readonly<Record<RowStatus, string>> = { verified: 'Verified', broken: 'Broken', 'after-break': 'Unverifiable' };

/** A tone always travels with a glyph (or icon) and a word: colour is never the only signal. */
export type Tone = 'normal' | 'info' | 'pending' | 'alarm' | 'stale' | 'dim';
export const TONE_TEXT: Readonly<Record<Tone, string>> = {
  normal: 'text-state-normal',
  info: 'text-accent',
  pending: 'text-state-pending',
  alarm: 'text-state-alarm',
  stale: 'text-state-stale',
  dim: 'text-text-dim',
};
export const TONE_GLYPH: Readonly<Record<Tone, string>> = { normal: '●', info: '◇', pending: '◐', alarm: '▲', stale: '◌', dim: '○' };
export const ROW_STATUS_TONE: Readonly<Record<RowStatus, Tone>> = { verified: 'normal', broken: 'alarm', 'after-break': 'stale' };

export const DOCK_COPY = {
  liveEmpty: 'The edge and cloud lanes play with scenarios. A live vehicle streams telemetry only.',
  loading: 'Preparing scenario…',
  error: 'This scenario could not be prepared. Choose another scenario.',
  edgeEmpty: 'No edge events yet.',
  cloudEmpty: 'No cloud events yet. The cloud acts on what the edge sends.',
  olderEvents: 'Earlier events are in the event log.',
  linkIdle: 'No link traffic yet.',
  linkTitle: 'Secured link',
  verify: 'Verify chain',
  tamper: 'Try tampering',
  tamperEnd: 'End tamper demo',
  tamperNeedsBlocks: 'Needs at least three blocks',
  keys: 'Keys',
  keysTitle: 'Signing keys (simulated)',
  keysSimulated:
    'Signatures in this showcase are simulated: each one is SHA-256 of the signer id and the block hash. No private key exists anywhere in the app, and nothing here provides real security.',
  keysHashing: 'Block hashes are real SHA-256. Verify chain recomputes every hash and link in the browser.',
  approvalTitle: 'Approval needed',
  approve: 'Approve and continue',
  rulebookChangesTitle: 'Changes in this scenario',
  rulebookRulesTitle: 'Rules in force',
  rulebookNoChanges: 'No changes yet. Cloud pushes and learned rules appear here.',
} as const;
