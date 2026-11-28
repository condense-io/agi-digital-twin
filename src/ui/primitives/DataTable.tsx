import { useMemo, useState, type ReactNode } from 'react';
import { ArrowDown, ArrowUp, ChevronsUpDown } from 'lucide-react';
import { cx } from './cx';
import { Icon } from './Icon';

export type SortDir = 'asc' | 'desc';

export interface Column<R> {
  key: string;
  header: ReactNode;
  /** Unit shown under the header. */
  unit?: string;
  /** Right-aligned mono numbers. */
  numeric?: boolean;
  /** Sort comparator (ascending); omit for an unsortable column. */
  compare?: (a: R, b: R) => number;
  cell: (row: R) => ReactNode;
  /** Visually hidden header text for icon-only columns. */
  srOnlyHeader?: boolean;
  className?: string;
}

export interface DataTableProps<R> {
  caption: string;
  columns: readonly Column<R>[];
  rows: readonly R[];
  rowKey: (r: R) => string;
  selectedKey?: string | null;
  onRowClick?: (r: R) => void;
  /** Initial sort (uncontrolled). */
  defaultSort?: { key: string; dir: SortDir };
  /** Rendered in one row when `rows` is empty. */
  empty?: ReactNode;
  className?: string;
}

/** Sort rows by a column; ties keep the incoming order (stable), so polling never reshuffles equal rows. */
export function sortRows<R>(rows: readonly R[], col: Column<R> | undefined, dir: SortDir): R[] {
  const out = [...rows];
  if (col?.compare) {
    const c = col.compare;
    const k = dir === 'asc' ? 1 : -1;
    out.sort((a, b) => k * c(a, b));
  }
  return out;
}

/** Sortable table: header buttons with direction icons and `aria-sort`, sticky header, subtle row hover (no zebra), selected row with an accent bar. */
export function DataTable<R>({ caption, columns, rows, rowKey, selectedKey, onRowClick, defaultSort, empty, className }: DataTableProps<R>) {
  const [sort, setSort] = useState(defaultSort ?? null);
  const col = columns.find((c) => c.key === sort?.key);
  const shown = useMemo(() => sortRows(rows, col, sort?.dir ?? 'asc'), [rows, col, sort?.dir]);
  const toggle = (c: Column<R>) => setSort((s) => (s?.key === c.key ? { key: c.key, dir: s.dir === 'asc' ? 'desc' : 'asc' } : { key: c.key, dir: c.numeric ? 'desc' : 'asc' }));

  return (
    <table className={cx('w-full border-collapse text-body-sm', className)}>
      <caption className="sr-only">{caption}</caption>
      <thead>
        <tr>
          {columns.map((c) => {
            const on = sort?.key === c.key;
            return (
              <th
                key={c.key}
                scope="col"
                aria-sort={c.compare ? (on ? (sort!.dir === 'asc' ? 'ascending' : 'descending') : 'none') : undefined}
                className={cx('sticky top-0 z-1 border-b border-line-strong bg-surface-1 px-2 py-2 align-bottom font-normal', c.numeric ? 'text-right' : 'text-left', c.className)}
              >
                {c.compare ? (
                  <button
                    type="button"
                    onClick={() => toggle(c)}
                    className={cx('label-caps -mx-1 inline-flex items-center gap-1 rounded-control px-1 py-0.5 hover:text-text-hi', c.numeric && 'flex-row-reverse', on && 'text-text-hi')}
                  >
                    <span className="text-left">
                      {c.header}
                      {c.unit ? <span className="block normal-case tracking-normal text-text-dim">{c.unit}</span> : null}
                    </span>
                    <Icon icon={on ? (sort!.dir === 'asc' ? ArrowUp : ArrowDown) : ChevronsUpDown} className={cx('size-3 shrink-0', !on && 'opacity-60')} />
                  </button>
                ) : (
                  <span className={cx('label-caps', c.srOnlyHeader && 'sr-only')}>{c.header}</span>
                )}
              </th>
            );
          })}
        </tr>
      </thead>
      <tbody>
        {shown.map((r) => {
          const k = rowKey(r);
          const on = k === selectedKey;
          return (
            <tr
              key={k}
              data-selected={on}
              onClick={onRowClick ? () => onRowClick(r) : undefined}
              className={cx('border-t border-line-subtle transition-colors duration-(--dur-fast) hover:bg-surface-2', onRowClick && 'cursor-pointer', on && 'bg-surface-3 shadow-[inset_2px_0_0_var(--color-accent)] hover:bg-surface-3')}
            >
              {columns.map((c) => (
                <td key={c.key} className={cx('h-10 px-2 py-1.5 align-middle', c.numeric ? 'num text-right text-data-sm' : 'text-left', c.className)}>
                  {c.cell(r)}
                </td>
              ))}
            </tr>
          );
        })}
        {!shown.length && empty ? (
          <tr>
            <td colSpan={columns.length}>{empty}</td>
          </tr>
        ) : null}
      </tbody>
    </table>
  );
}
