/**
 * Seeded randomness for the ecosystem generators. Generators take a RngSource so the same code runs inside
 * StoryDef.compose (`(name) => s.rng(name)`) and in the Detail panel (`composerRng(storyId, seed)`).
 * composerRng mirrors StoryComposer.rng in src/story/engine/compose.ts (stream key `story:<id>:<name>`, one
 * cached stream per name); test/ecosystem.models.test.ts proves the two produce identical fleet tracks.
 */
import { rngStream, type Rng } from '@/core/rng';

export type RngSource = (stream: string) => Rng;

export function composerRng(storyId: string, seed: number): RngSource {
  const cache = new Map<string, Rng>();
  return (stream) => {
    let r = cache.get(stream);
    if (!r) {
      r = rngStream(seed, `story:${storyId}:${stream}`);
      cache.set(stream, r);
    }
    return r;
  };
}

/** The focus (3D) vehicle's id: the same formula as StoryTimeline.vehicleId in src/story/engine/compose.ts. */
export const focusVehicleId = (storyId: string, seed: number): string => `Q1-${rngStream(seed, `vehicle:${storyId}`).int(1000, 9999)}`;

/** `count` distinct fleet ids `Q1-dddd`, none equal to `avoid`, drawn from the 'ids' stream. */
export function fleetIds(rng: RngSource, count: number, avoid: string): string[] {
  const r = rng('ids');
  const seen = new Set<string>([avoid]);
  const out: string[] = [];
  while (out.length < count) {
    const id = `Q1-${r.int(1000, 9999)}`;
    if (seen.has(id)) continue;
    seen.add(id);
    out.push(id);
  }
  return out;
}
