/**
 * Story effects layer: part highlight, isolation, flows, AR callouts and the dial warning on the car.
 * Contract: ./effectsApi.ts (frozen). Implementation: ./effects/**.
 * The twin runtime creates one layer per canvas; the DTC library's part viewer may create its own.
 */
import './effects/effects.css';
import type { CreateEffectsLayer } from './effectsApi';
import { StoryEffectsLayer } from './effects/layer';

export const createEffectsLayer: CreateEffectsLayer = (host) => new StoryEffectsLayer(host);
