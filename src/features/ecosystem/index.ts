/**
 * Ecosystem optimisation scenarios.
 * The registry (src/story/registry.ts) imports this file's default export. The flagship story stays first and keeps
 * its id ('ecosystem.grid-offline'): URLs, the launcher and tests refer to it.
 * Allowed imports here and in ./scenarios/** and ./model/**: '@/story/contracts' (types), '@/story/dtc', '@/core/*'
 * and each other. NEVER '@/story' (the barrel), '@/story/registry', React, three.js or the DOM.
 */
import type { CategoryModule } from '@/story/contracts';
import { gridOffline } from './scenarios/gridOffline';
import { highwayDetour } from './scenarios/highwayDetour';
import { serviceTriage } from './scenarios/serviceTriage';
import { warrantyForecast } from './scenarios/warrantyForecast';

const category: CategoryModule = { id: 'ecosystem', scenarios: [gridOffline, highwayDetour, serviceTriage, warrantyForecast] };
export default category;
