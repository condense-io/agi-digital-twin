/**
 * Ecosystem optimisation: the category detail panel (Inspector › first section on /twin).
 * Lazy-loaded by src/pages/twin/story/CategoryDetail.tsx; must stay a default export with CategoryDetailProps.
 */
import type { CategoryDetailProps } from '@/pages/twin/story/types';
import { DETOUR_STORY_ID } from '../model/detour';
import { GRID_STORY_ID } from '../model/grid';
import { TRIAGE_STORY_ID } from '../model/triage';
import { WARRANTY_STORY_ID } from '../model/warranty';
import { DetourDetail, GenericDetail, GridDetail, TriageDetail, WarrantyDetail } from './views';

export default function EcosystemDetail({ story }: CategoryDetailProps) {
  switch (story.def.id) {
    case GRID_STORY_ID:
      return <GridDetail story={story} />;
    case DETOUR_STORY_ID:
      return <DetourDetail story={story} />;
    case TRIAGE_STORY_ID:
      return <TriageDetail story={story} />;
    case WARRANTY_STORY_ID:
      return <WarrantyDetail story={story} />;
    default:
      return <GenericDetail story={story} />;
  }
}
