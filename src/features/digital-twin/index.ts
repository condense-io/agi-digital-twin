/**
 * Digital twin scenarios.
 * The registry (src/story/registry.ts) imports this file's default export. The flagship stays first with its id
 * 'digital-twin.drive-cycle'. Data files here and in ./scenarios/** and ./models/** import only '@/story/contracts'
 * (types), '@/story/parts', '@/story/drives' and '@/core/*' (see the build spec, rule 4).
 */
import type { CategoryModule } from '@/story/contracts';
import { driveCycle } from './scenarios/driveCycle';
import { fatigue } from './scenarios/fatigue';
import { regionalCalibration } from './scenarios/regionalCalibration';

const category: CategoryModule = { id: 'digital-twin', scenarios: [driveCycle, fatigue, regionalCalibration] };
export default category;
