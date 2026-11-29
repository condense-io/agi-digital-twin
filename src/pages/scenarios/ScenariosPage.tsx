/**
 * /scenarios: the category launcher in front of the twin . Data-driven from the registry, so
 * every category's scenarios appear here without editing this page.
 */
import { Link } from '@tanstack/react-router';
import { CATEGORIES_IN_ORDER } from '@/story/categories';
import { STORY_DRIVES } from '@/story/drives';
import { storiesOf } from '@/story/registry';
import { CategoryIcon } from '@/pages/twin/story/categoryIcons';
import { RESOLUTION_WORD } from '@/pages/twin/story/vocab';
import { fmtTime } from '@/pages/twin/format';
import { buttonClass } from '@/ui/primitives/Button';
import { Chip } from '@/ui/primitives/Chip';
import { PageHeader } from '../shared/PageHeader';

export default function ScenariosPage() {
  return (
    <div className="min-h-dvh bg-void pt-14 text-text-hi">
      <PageHeader
        title="Edge and cloud scenarios"
        description="Six capabilities of the in-vehicle edge model and the cloud model, each played as a scenario on the digital twin. All data is synthetic."
        right={
          <Link to="/twin" className={buttonClass('primary', 'md')}>
            Open the twin
          </Link>
        }
      />
      <div className="px-(--page-margin) py-8">
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-2 xl:grid-cols-3">
          {CATEGORIES_IN_ORDER.map((c) => (
            <section key={c.id} aria-labelledby={`cat-${c.id}`} className="flex min-w-0 flex-col rounded-surface border border-line-subtle bg-surface-1 p-5">
              <div className="flex items-center gap-2.5">
                <CategoryIcon id={c.id} size={20} className="shrink-0 text-accent" />
                <h2 id={`cat-${c.id}`} className="min-w-0 flex-1 text-title text-text-hi">
                  {c.name}
                </h2>
                <span className="num text-caption text-text-dim">{c.order} of 6</span>
              </div>
              <p className="mt-2 text-body-sm text-text-mid">{c.pitch}</p>
              <dl className="mt-3 grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-1 text-caption">
                <dt className="text-text-dim">Edge</dt>
                <dd className="text-text-mid">{c.edge}</dd>
                <dt className="text-text-dim">Cloud</dt>
                <dd className="text-text-mid">{c.cloud}</dd>
              </dl>
              <ul className="mt-4 flex flex-col gap-1 border-t border-line-subtle pt-3">
                {storiesOf(c.id).map((s) => (
                  <li key={s.id}>
                    <Link to="/twin" search={{ sc: s.id }} className="flex items-start gap-3 rounded-control px-2 py-2 transition-colors duration-(--dur-fast) hover:bg-surface-2">
                      <span className="min-w-0 flex-1">
                        <span className="block text-body-sm font-medium text-text-hi">{s.title}</span>
                        <span className="mt-0.5 block text-caption text-text-mid">{s.summary}</span>
                        <span className="mt-1.5 flex flex-wrap gap-1.5">
                          <Chip>{STORY_DRIVES[s.drive].label}</Chip>
                          {s.resolution?.[0] && <Chip>{RESOLUTION_WORD[s.resolution[0]]}</Chip>}
                          {s.dtc?.slice(0, 2).map((code) => (
                            <Chip key={code}>{code}</Chip>
                          ))}
                        </span>
                      </span>
                      <span className="num shrink-0 text-data-sm text-text-dim">{fmtTime(s.durationS, false)}</span>
                    </Link>
                  </li>
                ))}
              </ul>
            </section>
          ))}
        </div>
      </div>
    </div>
  );
}
