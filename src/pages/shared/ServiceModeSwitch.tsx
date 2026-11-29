/**
 * The Service Center's two options (REQUIREMENTS "2 options to choose from"): scene replay and remote diagnostics
 * (/service) or the DTC library (/dtc). Links styled as a segmented control; the current one is marked.
 */
import { Link } from '@tanstack/react-router';
import { cx } from '@/ui/primitives/cx';

const item =
  'inline-flex h-7 items-center whitespace-nowrap rounded-[5px] px-3 text-body-sm font-medium text-text-mid transition-colors duration-(--dur-fast) hover:text-text-hi ' +
  'aria-[current=page]:bg-surface-3 aria-[current=page]:text-text-hi aria-[current=page]:ring-1 aria-[current=page]:ring-inset aria-[current=page]:ring-accent-line';

export function ServiceModeSwitch({ className }: { className?: string }) {
  return (
    <nav aria-label="Service Center" className={cx('inline-flex shrink-0 items-center rounded-control border border-line-control bg-surface-2 p-0.5', className)}>
      <Link to="/service" className={item} activeOptions={{ exact: true, includeSearch: false }}>
        Scene replay and diagnostics
      </Link>
      <Link to="/dtc" className={item} activeOptions={{ exact: true, includeSearch: false }}>
        DTC library
      </Link>
    </nav>
  );
}
