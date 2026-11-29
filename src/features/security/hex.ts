/** Deterministic hex helpers for synthetic CAN payloads and display digests (no real hashing here). */
import type { Rng } from '@/core/rng';

/** `n` random bytes as upper-case hex pairs separated by single spaces ("0A 3F 7C"); '' for n = 0. */
export function hexBytes(rng: Rng, n: number): string {
  const out: string[] = [];
  for (let i = 0; i < n; i++) out.push(rng.int(0, 255).toString(16).toUpperCase().padStart(2, '0'));
  return out.join(' ');
}

/** 64 lower-case hex characters drawn from the rng: a SYNTHETIC digest for display, not computed from content. */
export function syntheticDigest(rng: Rng): string {
  let s = '';
  for (let i = 0; i < 32; i++) s += rng.int(0, 255).toString(16).padStart(2, '0');
  return s;
}

/** 11-bit CAN id as "0x6F1" (upper-case, at least 3 hex digits). */
export const canIdHex = (id: number): string => `0x${id.toString(16).toUpperCase().padStart(3, '0')}`;
