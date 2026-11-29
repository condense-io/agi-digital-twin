import { GripHorizontal } from 'lucide-react';
import { useRef, useState, type KeyboardEvent, type PointerEvent } from 'react';
import { Tip, type PanelApi } from '@/ui/panels';
import { Icon } from '@/ui/primitives';

const STEP = 16;
const STEP_LARGE = 64;

/** Drag-to-resize handle under the log viewport: pointer, keyboard (WAI-ARIA window splitter) and double-click to reset. */
export function LogResizeHandle({ api, controls }: { api: PanelApi; controls: string }) {
  const { min, max } = api.bounds;
  const size = api.state.size;
  const [dragging, setDragging] = useState(false);
  const start = useRef<{ size: number; y: number } | null>(null);
  const raf = useRef(0);

  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    const step = e.shiftKey ? STEP_LARGE : STEP;
    let handled = true;
    if (e.key === 'ArrowDown') api.dispatch({ type: 'resizeBy', delta: step });
    else if (e.key === 'ArrowUp') api.dispatch({ type: 'resizeBy', delta: -step });
    else if (e.key === 'Home') api.dispatch({ type: 'resize', size: min });
    else if (e.key === 'End') api.dispatch({ type: 'resize', size: max });
    else if (e.key === 'Enter') api.dispatch(size >= max ? { type: 'reset' } : { type: 'resize', size: max });
    else handled = false;
    if (handled) e.preventDefault();
  };
  const onPointerDown = (e: PointerEvent<HTMLDivElement>) => {
    e.preventDefault();
    e.currentTarget.setPointerCapture(e.pointerId);
    start.current = { size, y: e.clientY };
    setDragging(true);
  };
  const onPointerMove = (e: PointerEvent<HTMLDivElement>) => {
    const s = start.current;
    if (!s) return;
    const y = e.clientY;
    if (raf.current) cancelAnimationFrame(raf.current);
    raf.current = requestAnimationFrame(() => {
      raf.current = 0;
      api.dispatch({ type: 'resize', size: s.size + (y - s.y) });
    });
  };
  const release = (e: PointerEvent<HTMLDivElement>) => {
    start.current = null;
    setDragging(false);
    if (e.currentTarget.hasPointerCapture(e.pointerId)) e.currentTarget.releasePointerCapture(e.pointerId);
  };

  return (
    <Tip content="Drag to resize the event log">
      <div
        role="separator"
        tabIndex={0}
        aria-orientation="horizontal"
        aria-label="Resize the event log"
        aria-controls={controls}
        aria-valuemin={min}
        aria-valuemax={max}
        aria-valuenow={Math.round(size)}
        aria-valuetext={`${Math.round(size)} pixels`}
        className="q-notify-handle"
        data-dragging={dragging || undefined}
        onKeyDown={onKeyDown}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={release}
        onPointerCancel={release}
        onDoubleClick={() => api.dispatch({ type: 'reset' })}
      >
        <Icon icon={GripHorizontal} />
      </div>
    </Tip>
  );
}
