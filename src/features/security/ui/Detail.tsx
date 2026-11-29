/**
 * Security: the category detail panel (Inspector › first section on /twin).
 * Lazy-loaded by src/pages/twin/story/CategoryDetail.tsx; must stay a default export with CategoryDetailProps.
 */
import type { CategoryDetailProps } from '@/pages/twin/story/types';

export default function SecurityDetail({ story }: CategoryDetailProps) {
  return <p className="px-4 pb-2 text-body-sm text-text-mid">{story.def.summary}</p>;
}
