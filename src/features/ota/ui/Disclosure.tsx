import { useId, useState, type ReactNode } from 'react';
import { readStored, writeStored } from '@/ui/panels';
import { cx } from '@/ui/primitives';

/** A collapsible sub-section (h4, not sticky); the open state is remembered per viewer. */
export function Disclosure({ id, title, right, children }: { id: string; title: string; right?: ReactNode; children: ReactNode }) {
  const [open, setOpen] = useState<boolean>(() => {
    const v = readStored(`twin.ota.open.${id}`);
    return typeof v === 'boolean' ? v : true;
  });
  const uid = useId();
  const hId = `${uid}-h-${id}`;
  const bodyId = `${uid}-b-${id}`;
  const toggle = () => {
    const next = !open;
    setOpen(next);
    writeStored(`twin.ota.open.${id}`, next);
  };
  return (
    <section aria-labelledby={hId}>
      <div className="flex min-h-8 items-center justify-between gap-2">
        <h4 id={hId} className="m-0 min-w-0 flex-1">
          <button type="button" aria-expanded={open} aria-controls={bodyId} onClick={toggle} className="flex min-h-8 w-full items-center gap-2 rounded-control text-left text-title-sm text-text-hi hover:bg-surface-2">
            <span aria-hidden="true" className={cx('text-caption text-text-dim transition-transform duration-(--dur-fast) motion-reduce:transition-none', open && 'rotate-90')}>
              ▸
            </span>
            {title}
          </button>
        </h4>
        {right}
      </div>
      <div id={bodyId} hidden={!open} className="mt-2">
        {children}
      </div>
    </section>
  );
}
