import type { OtaPlan } from './model';
import { STAGED_PLAN } from './scenarios/stagedRollout';
import { VIRTUAL_PLAN } from './scenarios/virtualTest';
import { RECALL_PLAN } from './scenarios/targetedRecall';
import { REMOTE_PLAN } from './scenarios/remoteFix';

export const OTA_PLANS: Readonly<Record<string, OtaPlan>> = {
  [STAGED_PLAN.storyId]: STAGED_PLAN,
  [VIRTUAL_PLAN.storyId]: VIRTUAL_PLAN,
  [RECALL_PLAN.storyId]: RECALL_PLAN,
  [REMOTE_PLAN.storyId]: REMOTE_PLAN,
};

/** The plan, or an empty one (every stage pending) for an unknown id. */
export function planFor(storyId: string): OtaPlan {
  return OTA_PLANS[storyId] ?? { storyId, phases: [], notes: [] };
}
