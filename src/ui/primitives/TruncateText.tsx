import { useEffect, useRef, useState } from 'react';
import { Tooltip } from './Tooltip';
import { cx } from './cx';

/**
 * Text clamped to `lines` that is never lost: when it actually overflows, the full text shows in a tooltip on
 * hover, keyboard focus or tap (screen readers always get the full text). Truncation is visual only.
 */
export function TruncateText({ children, lines = 1, className }: { children: string; lines?: 1 | 2 | 3; className?: string }) {
  const ref = useRef<HTMLSpanElement>(null);
  const [cut, setCut] = useState(false);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const check = () => setCut(el.scrollWidth > el.clientWidth + 1 || el.scrollHeight > el.clientHeight + 1);
    check();
    const ro = new ResizeObserver(check);
    ro.observe(el);
    return () => ro.disconnect();
  }, [children, lines]);

  return (
    <Tooltip content={children} disabled={!cut}>
      <span ref={ref} className={cx('block min-w-0', lines === 1 ? 'truncate' : lines === 2 ? 'line-clamp-2' : 'line-clamp-3', className)}>
        {children}
      </span>
    </Tooltip>
  );
}
