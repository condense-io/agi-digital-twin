/** Rule lookup and labels for the simulations. Pure. */
import type { EdgeRule } from '@/story/contracts';
import { BASE_RULEBOOK } from '@/story/rulebook';

export function ruleById(id: string): EdgeRule {
  const r = BASE_RULEBOOK.rules.find((x) => x.id === id);
  if (!r) throw new Error(`Unknown rule ${id}`);
  return r;
}
export const ruleLabel = (r: EdgeRule): string => `Edge rule ${r.id} fires: ${r.condition}`;
export const actionLabel = (r: EdgeRule): string => `Edge action: ${r.action}`;
/** every key → 0 */
export function createValues(keys: readonly string[]): Record<string, number | null> {
  const v: Record<string, number | null> = {};
  for (const k of keys) v[k] = 0;
  return v;
}
