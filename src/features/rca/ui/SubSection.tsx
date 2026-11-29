/**
 * A collapsible block inside the RCA detail. Not sticky (the host Section's header is the sticky one). The
 * collapsed set is remembered per viewer under the layout key "twin.rca.collapsed".
 */
import { useId, useState, type ReactNode } from 'react';
import { ChevronRight } from 'lucide-react';
import { readStored, writeStored } from '@/ui/panels';
import { cx } from '@/ui/primitives/cx';
import { Icon } from '@/ui/primitives/Icon';

export const COLLAPSED_KEY = 'twin.rca.collapsed';

function readCollapsed(): string[] {
  const v = readStored(COLLAPSED_KEY);
  return Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : [];
}

export function SubSection({ name, title, right, children }: { name: string; title: string; right?: ReactNode; children: ReactNode }) {
  const id = useId();
  const [open, setOpen] = useState(() => !readCollapsed().includes(name));
  const toggle = () => {
    const next = !open;
    setOpen(next);
    const set = new Set(readCollapsed());
    if (next) set.delete(name);
    else set.add(name);
    writeStored(COLLAPSED_KEY, [...set]);
  };
  return (
    <section aria-labelledby={`${id}-h`} className="flex flex-col gap-2">
      <div className="flex min-h-8 items-center justify-between gap-2">
        <h4 id={`${id}-h`}>
          <button
            type="button"
            aria-expanded={open}
            aria-controls={`${id}-b`}
            onClick={toggle}
            className="label-caps -ml-1 inline-flex min-h-8 items-center gap-1 rounded-control px-1 text-text-dim hover:text-text-hi"
          >
            <span aria-hidden="true" className={cx('inline-flex', open && 'rotate-90')}>
              <Icon icon={ChevronRight} />
            </span>
            {title}
          </button>
        </h4>
        {right}
      </div>
      {/* `hidden` sits on a wrapper without display classes, so no utility can override it */}
      <div id={`${id}-b`} hidden={!open}>
        <div className="flex flex-col gap-2">{children}</div>
      </div>
    </section>
  );
}
