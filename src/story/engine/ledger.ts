/**
 * Hash-chained ledger of the secured edge↔cloud link (REQUIREMENTS §4). Every block hashes its payload and the
 * previous block's hash, so changing any block breaks every later link. Signatures are SIMULATED (sha256 of the
 * signer id and the block hash): no key material exists anywhere in the client.
 */
import type { LedgerBlock, LedgerKeyInfo, StoryEvent, StoryId } from '../contracts';
import { sha256 } from './sha256';

export const GENESIS_PREV = '0'.repeat(64);

/** Canonical JSON of the fields a block commits to (stable key order, numbers rounded to ms). */
export function canonicalPayload(e: Pick<StoryEvent, 'id' | 't' | 'source' | 'kind' | 'severity' | 'title' | 'dtc' | 'link' | 'part'>): string {
  return JSON.stringify([e.id, Math.round(e.t * 1000), e.source, e.kind, e.severity, e.title, e.dtc ?? [], e.link ?? null, e.part ?? null]);
}

export function blockHash(index: number, t: number, eventId: string | null, payloadHash: string, prevHash: string): string {
  return sha256(`${index}|${Math.round(t * 1000)}|${eventId ?? 'genesis'}|${payloadHash}|${prevHash}`);
}

export const simulatedSignature = (signer: string, hash: string): string => sha256(`sig|${signer}|${hash}`);

function fingerprint(id: string): string {
  return (sha256(`key|${id}`).slice(0, 20).match(/../g) ?? []).join(':').toUpperCase();
}

/** The two keys of a session: the vehicle's HSM key (edge, signs uplinks) and the cloud signing key (downlinks). */
export function sessionKeys(vehicleId: string): LedgerKeyInfo[] {
  const edge = `edge-hsm-${vehicleId.toLowerCase()}`;
  const cloud = 'cloud-sign-quantara-01';
  return [
    { id: edge, owner: 'edge', algorithm: 'ECDSA P-256', storage: 'HSM', fingerprint: fingerprint(edge), rotatedAt: '2026-09-01' },
    { id: cloud, owner: 'cloud', algorithm: 'Ed25519', storage: 'Cloud KMS', fingerprint: fingerprint(cloud), rotatedAt: '2026-10-15' },
  ];
}

/** Build the chain: genesis at t = 0, then one block per committed event (events must be sorted by t). */
export function buildLedger(storyId: StoryId, seed: number, events: readonly StoryEvent[], committed: (e: StoryEvent) => boolean, keys: readonly LedgerKeyInfo[]): LedgerBlock[] {
  const edgeKey = keys.find((k) => k.owner === 'edge')!.id;
  const cloudKey = keys.find((k) => k.owner === 'cloud')!.id;
  const genesisPayload = sha256(`session|${storyId}|${seed}`);
  const genesisHash = blockHash(0, 0, null, genesisPayload, GENESIS_PREV);
  const blocks: LedgerBlock[] = [
    { index: 0, t: 0, eventId: null, dir: 'none', payload: 'session', payloadHash: genesisPayload, prevHash: GENESIS_PREV, hash: genesisHash, signer: edgeKey, signature: simulatedSignature(edgeKey, genesisHash) },
  ];
  for (const e of events) {
    if (!committed(e)) continue;
    const prev = blocks[blocks.length - 1]!;
    const index = blocks.length;
    const payloadHash = sha256(canonicalPayload(e));
    const hash = blockHash(index, e.t, e.id, payloadHash, prev.hash);
    const dir = e.link?.dir ?? 'none';
    const signer = dir === 'down' || (dir === 'none' && (e.source === 'cloud' || e.source === 'service')) ? cloudKey : edgeKey;
    blocks.push({ index, t: e.t, eventId: e.id, dir, payload: e.link?.payload ?? 'local', payloadHash, prevHash: prev.hash, hash, signer, signature: simulatedSignature(signer, hash) });
  }
  return blocks;
}

/** Index of the first block that does not verify (bad link, hash or signature), or -1 when the chain is intact. */
export function verifyLedger(blocks: readonly LedgerBlock[]): number {
  for (let i = 0; i < blocks.length; i++) {
    const b = blocks[i]!;
    const prev = i === 0 ? GENESIS_PREV : blocks[i - 1]!.hash;
    if (b.index !== i || b.prevHash !== prev) return i;
    if (b.hash !== blockHash(b.index, b.t, b.eventId, b.payloadHash, b.prevHash)) return i;
    if (b.signature !== simulatedSignature(b.signer, b.hash)) return i;
  }
  return -1;
}

/** "3f9a…c21b": a hash shortened for display. */
export const shortHash = (h: string, n = 4): string => (h.length <= 2 * n ? h : `${h.slice(0, n)}…${h.slice(-n)}`);
