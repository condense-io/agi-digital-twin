/**
 * QUANTARA UI primitives (docs/UI_SYSTEM_SPEC.md §5). Token-driven (src/styles/index.css), accessible, small
 * APIs. Shared by the landing, /twin and /fleet. States: hover steps the surface up one level, focus is the
 * global 2 px accent ring, pressed / selected use accent-line, disabled is 45 % opacity with aria-disabled.
 *
 * Index (one line each):
 * - Button          text button: primary | secondary | ghost | glass, sm 28 / md 32 / lg 44 px; pressed, loading, disabled.
 * - IconButton      square icon-only button; `label` (accessible name) is required.
 * - buttonClass     the Button look as a class string, for links (router <Link>, <a>) styled as buttons.
 * - Chip            neutral 22 px chip (surface-2, text-mid), at most 24 characters.
 * - StateChip       glyph + word state chip (Normal, Pending, Alarm, Stale, No data, Virtual value).
 * - SourceChip      "Synthetic data" source chip with a dot.
 * - CountBadge      18 px mono count badge.
 * - Card            surface-1 card, 8 px radius; `active` (surface-2 + accent-line) and `interactive` hover.
 * - Eyebrow         landing eyebrow: mono index, 24 px rule, caps label (CSS caps).
 * - SectionHeader   landing header: eyebrow, display-1 (h1) or display-2 (h2) heading, intro paragraph.
 * - PanelHeader     panel header: label-caps title with an optional right slot; optionally sticky.
 * - Stat            dt/dd statistic (value + unit + label) for use inside a <dl>; landing or KPI size.
 * - Tooltip         hover (400 ms) / focus / tap tooltip with aria-describedby; Escape dismisses.
 * - TruncateText    clamps to 1–3 lines and reveals the full text in a Tooltip only when it overflows.
 * - Kbd             keyboard key in mono 11 px.
 * - Signal          VSS signal path that wraps at its dots.
 * - useDismiss      Escape / outside-press / focus-return (and optional Tab trap) for menus, popovers, drawers.
 * - Icon            lucide-react wrapper: 16 / 20 px, stroke 1.75, currentColor, aria-hidden.
 * - SegmentedControl, SearchField, Tabs, Toolbar, DataTable, Skeleton, EmptyState, Banner: Meta-style app controls.
 * - cx              class-name join helper.
 */
export { Button, IconButton, buttonClass, type ButtonProps, type ButtonSize, type ButtonVariant, type IconButtonProps } from './Button';
export { Chip, CountBadge, SourceChip, StateChip, type ChipState } from './Chip';
export { Card, type CardProps } from './Card';
export { Eyebrow, PanelHeader, SectionHeader, type SectionHeaderProps } from './SectionHeader';
export { Stat, type StatProps } from './Stat';
export { TOOLTIP_DELAY, Tooltip, type TooltipProps } from './Tooltip';
export { TruncateText } from './TruncateText';
export { Kbd } from './Kbd';
export { Signal } from './Signal';
export { focusables, useDismiss, type DismissOptions } from './useDismiss';
export { Icon } from './Icon';
export { SegmentedControl, type SegmentedControlProps, type SegmentedOption } from './SegmentedControl';
export { SearchField, type SearchFieldProps } from './SearchField';
export { Tabs, tabPanelProps, type TabItem, type TabsProps } from './Tabs';
export { Toolbar } from './Toolbar';
export { DataTable, sortRows, type Column, type DataTableProps, type SortDir } from './DataTable';
export { Skeleton } from './Skeleton';
export { EmptyState } from './EmptyState';
export { Banner } from './Banner';
export { rovingIndex } from './roving';
export { cx } from './cx';
