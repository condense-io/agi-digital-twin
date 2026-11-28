/**
 * Panel system (spec §4, §5; user requirement "every panel expandable"): docked panels that collapse to an
 * icon rail, resize by pointer or keyboard within bounds, maximise over their workspace and remember their
 * layout per viewer; bottom sheets with snap points on phones; a collision-aware popover; tooltips and
 * TextReveal for text that must fit a fixed slot (full text on hover, focus or tap). No dependencies beyond React.
 */
export { BottomSheet, useSheet, type SheetApi } from './BottomSheet';
export { Divider, Section, Segmented, Switch, Tabs, type SegOption, type TabDef } from './controls';
export { Icon, type IconName } from './icons';
export * from './layout';
export { Popover, type PopoverProps } from './Popover';
export { CollapsibleRail, MaximiseButton, ResizeHandle, ResizablePanel, revealSection, type RailItem, type ResizablePanelProps } from './ResizablePanel';
export { readStored, writeStored, LAYOUT_PREFIX } from './storage';
export { TextReveal, Tip } from './Tip';
export { usePanel, type PanelApi } from './usePanel';
