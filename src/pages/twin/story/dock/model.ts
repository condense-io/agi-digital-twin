/** Edge–Cloud dock view model: pure functions (no React, no DOM), unit-tested in Node. */
import { CLOUD_STAGES, EDGE_STAGES, LANE_OF, type CloudStage, type EdgeStage, type Lane, type LedgerBlock, type LedgerKeyInfo, type LinkHop, type StoryEvent } from '@/story/contracts';
import { shortHash, verifyLedger } from '@/story/engine/ledger';
import { sha256 } from '@/story/engine/sha256';

export type AnyStage = EdgeStage | CloudStage;
export const LANE_STAGES: Readonly<Record<Lane, readonly AnyStage[]>> = { edge: EDGE_STAGES, cloud: CLOUD_STAGES };

export function laneEvents(events: readonly StoryEvent[], lane: Lane, limit: number): StoryEvent[] {
  const out: StoryEvent[] = [];
  for (let i = events.length - 1; i >= 0 && out.length < limit; i--) if (LANE_OF[events[i]!.source] === lane) out.push(events[i]!);
  return out;
}

export function litStage(events: readonly StoryEvent[], lane: Lane): AnyStage | null {
  const valid = LANE_STAGES[lane];
  for (let i = events.length - 1; i >= 0; i--) {
    const e = events[i]!;
    if (LANE_OF[e.source] === lane && e.stage && valid.includes(e.stage)) return e.stage;
  }
  return null;
}

export function visitedStages(events: readonly StoryEvent[], lane: Lane): Set<AnyStage> {
  const valid = LANE_STAGES[lane];
  const out = new Set<AnyStage>();
  for (const e of events) if (LANE_OF[e.source] === lane && e.stage && valid.includes(e.stage)) out.add(e.stage);
  return out;
}

export const FLIGHT_S = 1.6;
export const ARRIVED_HOLD_S = 0.8;
export const QUARANTINE_HOLD_S = 6;
export const MAX_PACKETS = 3;

export interface Packet {
  eventId: string;
  dir: 'up' | 'down';
  payload: LinkHop['payload'];
  bytes: number;
  latencyMs: number;
  blocked: boolean;
  /** 0 = edge end, 1 = cloud end, quantised to 0.02 */
  x: number;
  phase: 'flying' | 'arrived' | 'quarantined';
}

const q = (x: number) => Math.round(x * 50) / 50;

export function packetsAt(linkEvents: readonly StoryEvent[], t: number): Packet[] {
  const out: Packet[] = [];
  for (let i = linkEvents.length - 1; i >= 0 && out.length < MAX_PACKETS; i--) {
    const e = linkEvents[i]!;
    const link = e.link!;
    const age = t - e.t;
    if (age < -1e-6) continue;
    if (age > FLIGHT_S + QUARANTINE_HOLD_S) break;
    const up = link.dir === 'up';
    let x: number;
    let phase: Packet['phase'];
    if (link.blocked) {
      const half = FLIGHT_S / 2;
      if (age < half) {
        phase = 'flying';
        x = up ? age / FLIGHT_S : 1 - age / FLIGHT_S;
      } else if (age < half + QUARANTINE_HOLD_S) {
        phase = 'quarantined';
        x = 0.5;
      } else continue;
    } else if (age < FLIGHT_S) {
      phase = 'flying';
      x = up ? age / FLIGHT_S : 1 - age / FLIGHT_S;
    } else if (age < FLIGHT_S + ARRIVED_HOLD_S) {
      phase = 'arrived';
      x = up ? 1 : 0;
    } else continue;
    out.push({ eventId: e.id, dir: link.dir, payload: link.payload, bytes: link.bytes, latencyMs: link.latencyMs, blocked: !!link.blocked, x: q(Math.min(1, Math.max(0, x))), phase });
  }
  return out;
}

export const packetKey = (ps: readonly Packet[]): string => ps.map((p) => `${p.eventId}:${p.phase}:${p.x}`).join('|');

export function seekTargetFor(e: Pick<StoryEvent, 't'>, now: number, gates: readonly { t: number; id: string }[], isApproved: (id: string) => boolean): number | null {
  if (Math.abs(now - e.t) < 0.05) return null;
  if (gates.some((g) => Math.abs(g.t - e.t) < 1e-6 && !isApproved(g.id))) return Math.max(0, e.t - 0.01);
  return e.t;
}

const NBSP = ' ';
export function fmtBytes(n: number): string {
  if (n < 1024) return `${Math.round(n)}${NBSP}B`;
  if (n < 1048576) {
    const k = n / 1024;
    return `${k >= 10 ? Math.round(k) : Math.round(k * 10) / 10}${NBSP}kB`;
  }
  return `${(n / 1048576).toFixed(1)}${NBSP}MB`;
}

export type RowStatus = 'verified' | 'broken' | 'after-break';
export interface LedgerRow {
  index: number;
  t: number;
  eventId: string | null;
  title: string;
  dir: LedgerBlock['dir'];
  payload: LedgerBlock['payload'];
  hashShort: string;
  prevShort: string;
  /** prevHash equals the previous block's hash */
  linked: boolean;
  signer: string;
  signerOwner: 'edge' | 'cloud';
  blocked: boolean;
  status: RowStatus;
}

export function ledgerRows(blocks: readonly LedgerBlock[], eventById: (id: string) => StoryEvent | null, keys: readonly LedgerKeyInfo[], brokenAt: number, limit = 40): LedgerRow[] {
  const out: LedgerRow[] = [];
  for (let i = blocks.length - 1; i >= 0 && out.length < limit; i--) {
    const b = blocks[i]!;
    const e = b.eventId ? eventById(b.eventId) : null;
    const prev = i > 0 ? blocks[i - 1]! : null;
    out.push({
      index: b.index,
      t: b.t,
      eventId: b.eventId,
      title: e?.title ?? 'Session opened',
      dir: b.dir,
      payload: b.payload,
      hashShort: shortHash(b.hash),
      prevShort: shortHash(b.prevHash),
      linked: prev ? b.prevHash === prev.hash : b.prevHash === '0'.repeat(64),
      signer: b.signer,
      signerOwner: keys.find((k) => k.id === b.signer)?.owner ?? 'edge',
      blocked: !!e?.link?.blocked,
      status: brokenAt < 0 || i < brokenAt ? 'verified' : i === brokenAt ? 'broken' : 'after-break',
    });
  }
  return out;
}

/** A tamper demonstration on a COPY of the chain: block `tampered` gets a forged payload hash. */
export interface TamperDemo {
  copy: LedgerBlock[];
  tampered: number;
  /** first block that fails verifyLedger on the copy (equals `tampered`) */
  brokenAt: number;
}

/** Null while the chain has fewer than three blocks (genesis + 2). */
export function tamperDemo(blocks: readonly LedgerBlock[]): TamperDemo | null {
  if (blocks.length < 3) return null;
  const k = blocks.length - 2;
  const copy = blocks.map((b) => ({ ...b }));
  copy[k] = { ...copy[k]!, payloadHash: sha256(`tampered|${k}`) };
  return { copy, tampered: k, brokenAt: verifyLedger(copy) };
}

export async function crossCheckHead(b: LedgerBlock, subtle: SubtleCrypto | null = globalThis.crypto?.subtle ?? null): Promise<'match' | 'mismatch' | 'unavailable'> {
  if (!subtle) return 'unavailable';
  try {
    const input = `${b.index}|${Math.round(b.t * 1000)}|${b.eventId ?? 'genesis'}|${b.payloadHash}|${b.prevHash}`;
    const buf = await subtle.digest('SHA-256', new TextEncoder().encode(input));
    const hex = [...new Uint8Array(buf)].map((x) => x.toString(16).padStart(2, '0')).join('');
    return hex === b.hash ? 'match' : 'mismatch';
  } catch {
    return 'unavailable';
  }
}
