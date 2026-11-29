/** Stories that feature a code, for "Play on the twin". */
import { CATEGORY_META } from '@/story/categories';
import type { CategoryId, StoryDef } from '@/story/contracts';
import { STORIES } from '@/story/registry';

export type StoryLike = Pick<StoryDef, 'id' | 'title' | 'summary' | 'category' | 'dtc'>;
export interface StoryLink {
  id: string;
  title: string;
  summary: string;
  category: CategoryId;
  categoryName: string;
}

/** Stories whose dtc list includes the code, in category order (CATEGORY_META.order), then registry order. */
export function storiesForCode(code: string, stories: readonly StoryLike[] = STORIES): StoryLink[] {
  const c = code.toUpperCase();
  return stories
    .map((s, i) => ({ s, i }))
    .filter(({ s }) => (s.dtc ?? []).includes(c))
    .sort((a, b) => CATEGORY_META[a.s.category].order - CATEGORY_META[b.s.category].order || a.i - b.i)
    .map(({ s }) => ({ id: s.id, title: s.title, summary: s.summary, category: s.category, categoryName: CATEGORY_META[s.category].name }));
}
