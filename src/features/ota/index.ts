/**
 * OTA and consent scenarios.
 * The registry imports this default export. The flagship 'ota.staged-rollout' stays first.
 */
import type { CategoryModule } from '@/story/contracts';
import { stagedRollout } from './scenarios/stagedRollout';
import { virtualTest } from './scenarios/virtualTest';
import { targetedRecall } from './scenarios/targetedRecall';
import { remoteFix } from './scenarios/remoteFix';

const category: CategoryModule = { id: 'ota', scenarios: [stagedRollout, virtualTest, targetedRecall, remoteFix] };
export default category;
