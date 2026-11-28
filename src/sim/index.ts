/**
 * Public entry for the simulation. The twin UI imports ONLY from '@/sim'.
 * - createSim(): the worker-backed synthetic simulation (src/sim/realSim.ts; engine in src/core).
 * - createLiveSim(id): follows a live fleet vehicle via the local read-only /api (src/sim/liveSim.ts).
 */
export { createSim } from './realSim';
export type { CreateSimOptions } from './realSim';
export { createLiveSim, isLiveVehicleId, liveScenarioId } from './liveSim';
