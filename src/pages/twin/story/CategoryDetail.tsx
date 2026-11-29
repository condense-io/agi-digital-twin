/**
 * Hosts the loaded story's category detail panel (Inspector, first section). Fixed lazy-import map: each category
 * category provides its own src/features/<category>/ui/Detail.tsx.
 */
import { lazy, Suspense, type ComponentType, type LazyExoticComponent } from 'react';
import { CATEGORY_META } from '@/story/categories';
import type { CategoryId } from '@/story/contracts';
import { Section } from '@/ui/panels';
import { useStory } from './hooks';
import { STORY_SECTIONS, type CategoryDetailProps } from './types';

const DETAIL: Record<CategoryId, LazyExoticComponent<ComponentType<CategoryDetailProps>>> = {
  rca: lazy(() => import('@/features/rca/ui/Detail')),
  ecosystem: lazy(() => import('@/features/ecosystem/ui/Detail')),
  'digital-twin': lazy(() => import('@/features/digital-twin/ui/Detail')),
  security: lazy(() => import('@/features/security/ui/Detail')),
  ota: lazy(() => import('@/features/ota/ui/Detail')),
  notification: lazy(() => import('@/features/notification/ui/Detail')),
};

export function CategoryDetailSection() {
  const story = useStory();
  if (!story) return null;
  const C = DETAIL[story.def.category];
  return (
    <Section id={STORY_SECTIONS.detail} title={CATEGORY_META[story.def.category].name}>
      <Suspense fallback={<p className="px-4 pb-2 text-body-sm text-text-mid">Loading…</p>}>
        <C story={story} />
      </Suspense>
    </Section>
  );
}
