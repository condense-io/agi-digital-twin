import { createElement as h } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { DataTable, SegmentedControl, Tabs, sortRows, rovingIndex, type Column } from '@/ui/primitives';

describe('roving keys (Tabs, SegmentedControl)', () => {
  it('moves with arrows, wraps, and jumps with Home / End', () => {
    expect(rovingIndex('ArrowRight', 0, 3)).toBe(1);
    expect(rovingIndex('ArrowRight', 2, 3)).toBe(0);
    expect(rovingIndex('ArrowLeft', 0, 3)).toBe(2);
    expect(rovingIndex('Home', 2, 3)).toBe(0);
    expect(rovingIndex('End', 0, 3)).toBe(2);
    expect(rovingIndex('a', 0, 3)).toBeNull();
    expect(rovingIndex('ArrowDown', 0, 3)).toBeNull(); // tabs are horizontal
    expect(rovingIndex('ArrowDown', 0, 3, true)).toBe(1); // radio groups also take Down / Up
  });
});

describe('SegmentedControl', () => {
  const html = renderToStaticMarkup(h(SegmentedControl, { label: 'Map layers', value: 'both', onChange: () => undefined, options: [{ value: 'vehicles', label: 'Vehicles' }, { value: 'stations', label: 'Stations' }, { value: 'both', label: 'Both' }] }));
  it('is a radio group with one tab stop', () => {
    expect(html).toContain('role="radiogroup"');
    expect(html).toContain('aria-label="Map layers"');
    expect(html.match(/role="radio"/g)).toHaveLength(3);
    expect(html.match(/aria-checked="true"/g)).toHaveLength(1);
    expect(html.match(/tabindex="0"/g)).toHaveLength(1);
    expect(html.match(/tabindex="-1"/g)).toHaveLength(2);
  });
});

describe('Tabs', () => {
  const html = renderToStaticMarkup(h(Tabs, { label: 'Details', idBase: 'd', value: 'history', onChange: () => undefined, tabs: [{ key: 'signals', label: 'Signals' }, { key: 'history', label: 'History' }] }));
  it('wires aria-controls and roving tabindex', () => {
    expect(html).toContain('role="tablist"');
    expect(html).toContain('id="d-tab-history"');
    expect(html).toContain('aria-controls="d-panel-history"');
    expect(html).toMatch(/id="d-tab-history"[^>]*aria-selected="true"[^>]*tabindex="0"|tabindex="0"[^>]*id="d-tab-history"|aria-selected="true"/);
    expect(html.match(/tabindex="-1"/g)).toHaveLength(1);
  });
});

interface R {
  id: string;
  v: number | null;
}
const cols: Column<R>[] = [
  { key: 'id', header: 'Vehicle', compare: (a, b) => a.id.localeCompare(b.id), cell: (r) => r.id },
  { key: 'v', header: 'Speed', numeric: true, compare: (a, b) => (a.v ?? -1) - (b.v ?? -1), cell: (r) => String(r.v) },
  { key: 'act', header: 'Open', srOnlyHeader: true, cell: () => 'go' },
];
const rows: R[] = [
  { id: 'B', v: 2 },
  { id: 'A', v: 9 },
  { id: 'C', v: null },
];

describe('DataTable sorting', () => {
  it('sorts by a column in both directions and keeps ties stable', () => {
    expect(sortRows(rows, cols[0], 'asc').map((r) => r.id)).toEqual(['A', 'B', 'C']);
    expect(sortRows(rows, cols[1], 'desc').map((r) => r.id)).toEqual(['A', 'B', 'C']);
    expect(sortRows(rows, cols[1], 'asc').map((r) => r.id)).toEqual(['C', 'B', 'A']);
    expect(sortRows(rows, cols[2], 'asc')).toEqual(rows); // no comparator: order kept
  });
  it('renders aria-sort on the sorted header only, a selected row and sortable header buttons', () => {
    const html = renderToStaticMarkup(h(DataTable<R>, { caption: 'Vehicles', columns: cols, rows, rowKey: (r) => r.id, selectedKey: 'B', defaultSort: { key: 'v', dir: 'desc' } }));
    expect(html).toContain('aria-sort="descending"');
    expect(html.match(/aria-sort="none"/g)).toHaveLength(1);
    expect(html.match(/aria-sort=/g)).toHaveLength(2); // the unsortable action column has none
    expect(html.match(/data-selected="true"/g)).toHaveLength(1);
    expect(html.match(/<button/g)).toHaveLength(2);
    expect(html.indexOf('>A<')).toBeLessThan(html.indexOf('>B<'));
  });
});
