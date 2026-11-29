/**
 * Root-cause analysis scenarios.
 * The registry (src/story/registry.ts) imports this file's default export. Keep the flagship story first and keep
 * its id ('rca.bms-thermal'): URLs, the launcher and tests refer to it.
 * Allowed imports here and in every data file of this folder outside ui/: '@/story/contracts' (types),
 * '@/story/parts', '@/story/dtc', '@/story/rulebook', '@/story/drives', '@/story/categories',
 * '@/story/engine/player', '@/core/*'. NEVER '@/story' (the barrel) or '@/story/registry' (import cycle), and
 * nothing from React, three.js or the DOM.
 */
import type { CategoryModule } from '@/story/contracts';
import { bmsThermal } from './scenarios/bmsThermal';
import { contactorStuck } from './scenarios/contactorStuck';
import { dcdc12v } from './scenarios/dcdc12v';
import { inverterCooling } from './scenarios/inverterCooling';
import { packImbalance } from './scenarios/packImbalance';

const category: CategoryModule = { id: 'rca', scenarios: [bmsThermal, inverterCooling, contactorStuck, dcdc12v, packImbalance] };
export default category;
