/**
 * Fixed-import story registry.
 * Each category fills only its own src/features/<category>/index.ts (default export: a CategoryModule).
 */
import type { ScenarioInfo } from '@/core/contracts';
import rca from '@/features/rca';
import ecosystem from '@/features/ecosystem';
import digitalTwin from '@/features/digital-twin';
import security from '@/features/security';
import ota from '@/features/ota';
import notification from '@/features/notification';
import type { CategoryId, CategoryModule, StoryDef, StoryId } from './contracts';

/** In category order (CATEGORY_META.order). */
export const CATEGORY_MODULES: readonly CategoryModule[] = [rca, ecosystem, digitalTwin, security, ota, notification];

/** Every story, category order, each category's flagship first. */
export const STORIES: readonly StoryDef[] = CATEGORY_MODULES.flatMap((m) => m.scenarios);

const BY_ID = new Map<string, StoryDef>(STORIES.map((s) => [s.id, s]));

/** The story /twin opens without ?sc= (the RCA worked example). Must stay the first story. */
export const DEFAULT_STORY_ID: StoryId = 'rca.bms-thermal';

export const getStory = (id: string): StoryDef | null => BY_ID.get(id) ?? null;
export const isStoryId = (id: string): boolean => BY_ID.has(id);
export const storiesOf = (category: CategoryId): readonly StoryDef[] => CATEGORY_MODULES.find((m) => m.id === category)?.scenarios ?? [];

/** The scenario list a StorySim exposes (SimController.scenarios), default story first. */
export const STORY_INFOS: readonly ScenarioInfo[] = STORIES.map((s) => ({ id: s.id, title: s.title, description: s.summary, durationS: s.durationS }));
