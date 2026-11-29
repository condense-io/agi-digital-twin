/**
 * Shared types and section ids for the twin page's story UI.
 * Section ids are the targets of the collapsed rails' buttons: a component that renders a section uses its id.
 */
import type { StoryHandle } from '@/story/storySim';

/** Props of every category's detail panel (src/features/<category>/ui/Detail.tsx, default export). */
export interface CategoryDetailProps {
  story: StoryHandle;
}

export const STORY_SECTIONS = {
  /** left panel: category and scenario picker (foundation) */
  scenario: 'twin-sec-story',
  /** left panel: storyline steps and approval gates (foundation) */
  storyline: 'twin-sec-storyline',
  /** right panel: the category detail (each category's Detail.tsx, hosted by CategoryDetail.tsx) */
  detail: 'twin-sec-detail',
  /** right panel: the categorised event log */
  events: 'twin-sec-events',
  /** bottom dock: edge lane, secured link + ledger, cloud lane */
  edge: 'twin-sec-edge',
  link: 'twin-sec-link',
  cloud: 'twin-sec-cloud',
} as const;
