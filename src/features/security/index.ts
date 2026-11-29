/**
 * Security scenarios (category 4). The registry (src/story/registry.ts) imports this
 * file's default export. The flagship 'security.can-malware' stays first: URLs, the launcher and tests refer to it.
 * Data files here import only '@/story/contracts' (types), '@/core/*' and files of this folder.
 */
import type { CategoryModule } from '@/story/contracts';
import { adasSpoofing } from './scenarios/adasSpoofing';
import { busOff } from './scenarios/busOffImpersonation';
import { canMalware } from './scenarios/canMalware';
import { obdDongle } from './scenarios/obdDongle';
import { rogueCharger } from './scenarios/rogueCharger';
import { tcuIntrusion } from './scenarios/tcuIntrusion';

const category: CategoryModule = { id: 'security', scenarios: [canMalware, obdDongle, busOff, tcuIntrusion, rogueCharger, adasSpoofing] };
export default category;
