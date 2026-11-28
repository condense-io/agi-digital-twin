import type { KeyboardEvent as ReactKeyboardEvent, RefObject } from 'react';
import type { SensorReading, TellTaleId, TellTaleState } from '@/core/contracts';
import { LAMP_SOURCES } from '@/core/lamps';
import { Popover } from '@/ui/panels';
import { cx } from '@/ui/primitives/cx';
import { HEALTH_COLOR, HEALTH_GLYPH, VIRTUAL_GLYPH } from '@/ui/health';
import { TellTaleIcon } from '@/ui/TellTaleIcon';
import { TELL_TALE_NAME } from '@/ui/tellTaleGlyphs';
import { channelNames, DIAGNOSIS_WORD, HEALTH_WORD, LAMP_STATE_WORD } from '../names';
import { explainLamp, residualLine, thresholdText, valueLine } from '../sensorText';
import { useSimFrame } from '../simHooks';
import { useTwinUi } from '../store';

/** The channels a lamp shows: its table entry (lamps.ts); the network lamp lists only what has timed out. */
export function lampMembers(lamp: TellTaleId, sensors: readonly SensorReading[]): SensorReading[] {
  const src = LAMP_SOURCES[lamp];
  const out: SensorReading[] = [];
  for (const id of src.ids) {
    const s = sensors.find((x) => x.id === id);
    if (s && (!src.timeouts || s.health === 'STALE' || s.health === 'NO_DATA')) out.push(s);
  }
  return out;
}

/** The popover stays inside the window, below the lamp row (it never covers the strip it belongs to). */
const boundaryBelow = (strip: RefObject<HTMLElement | null>) => () => {
  const r = strip.current?.getBoundingClientRect();
  return { left: 0, top: r ? Math.max(0, r.top - 4) : 0, right: window.innerWidth, bottom: window.innerHeight };
};

/**
 * A lamp's popover: its state (glyph, colour, words), what it watches, why it is lit, and one row per channel
 * feeding it (measured, estimate, residual, rule threshold, health, diagnosis) — the same words as the 3D
 * hotspot tooltips (sensorText.ts). Values refresh at ≤ 10 Hz; text wraps, the list scrolls inside. A row
 * selects (and frames) its channel. The lamp's channels light up in the 3D view while it is open.
 */
export function LampPopover({
  lamp,
  id,
  anchor,
  strip,
  panelRef,
  onClose,
  onPointerEnter,
  onPointerLeave,
  onKeyDown,
}: {
  lamp: TellTaleId;
  id: string;
  anchor: HTMLElement;
  strip: RefObject<HTMLElement | null>;
  panelRef: RefObject<HTMLDivElement | null>;
  onClose: (reason: 'escape' | 'outside') => void;
  onPointerEnter: () => void;
  onPointerLeave: () => void;
  onKeyDown: (e: ReactKeyboardEvent<HTMLDivElement>) => void;
}) {
  const frame = useSimFrame(10);
  const select = useTwinUi((s) => s.select);
  const selected = useTwinUi((s) => s.selected);
  const lampFilter = useTwinUi((s) => s.lampFilter);
  const set = useTwinUi((s) => s.set);

  const src = LAMP_SOURCES[lamp];
  const state: TellTaleState = frame?.tellTales[lamp] ?? 'NOT_AVAILABLE';
  const members = frame ? lampMembers(lamp, frame.sensors) : [];
  const why = frame ? explainLamp(state, members) : null;
  const speed = Math.abs(frame?.speedKmh ?? 0);
  const titleId = `${id}-t`;

  return (
    <Popover
      anchor={anchor}
      open
      id={id}
      onClose={onClose}
      role="dialog"
      aria-labelledby={titleId}
      side="bottom"
      width={360}
      boundary={boundaryBelow(strip)}
      inside={[strip]}
      panelRef={panelRef}
      onPointerEnter={onPointerEnter}
      onPointerLeave={onPointerLeave}
      onKeyDown={onKeyDown}
    >
      <div className="flex items-start gap-2.5">
        <span className="mt-0.5 shrink-0">
          <TellTaleIcon id={lamp} state={state} size={24} />
        </span>
        <div className="min-w-0">
          <h3 id={titleId} className="text-title-sm text-text-hi">
            {TELL_TALE_NAME[lamp]}
          </h3>
          <p className="text-caption font-medium text-text-hi">{LAMP_STATE_WORD[state]}</p>
        </div>
      </div>
      <p className="mt-2 text-caption text-text-dim">{src.watches}</p>
      {why && <p className="mt-2 rounded-control border border-line-subtle bg-surface-1 px-2.5 py-2 text-body-sm text-text-hi">{why}</p>}
      {src.timeouts && (
        <p className="mt-2 text-caption text-text-mid">
          <span className="num">{src.ids.length}</span> channels watched · {members.length ? <><span className="num">{members.length}</span> timed out</> : 'all arriving on time'}
        </p>
      )}
      {members.length > 0 && (
        <ul className="mt-2.5 flex flex-col gap-1.5" aria-label={`Channels feeding ${TELL_TALE_NAME[lamp]}`}>
          {members.map((s) => {
            const on = s.id === selected;
            const names = channelNames(s.id, s.label);
            return (
              <li key={s.id}>
                <button
                  type="button"
                  data-lamp-row
                  onClick={() => select(s.id, true)}
                  aria-pressed={on}
                  className={cx(
                    'w-full rounded-control border px-2.5 py-2 text-left transition-colors duration-(--dur-fast)',
                    on
                      ? 'border-accent-line bg-surface-3'
                      : s.health === 'ALARM'
                        ? 'border-state-alarm/55 bg-state-alarm-subtle hover:bg-surface-2'
                        : 'border-line-subtle bg-surface-1 hover:bg-surface-2',
                  )}
                >
                  <span className="flex items-start gap-1.5">
                    <span aria-hidden="true" className="leading-5" style={{ color: HEALTH_COLOR[s.health] }}>
                      {HEALTH_GLYPH[s.health]}
                    </span>
                    <span className="min-w-0 flex-1 text-body-sm font-medium text-text-hi">{names.dense}</span>
                    <span className="shrink-0 text-caption text-text-mid">
                      {HEALTH_WORD[s.health]}
                      {s.diagnosis ? ` · ${DIAGNOSIS_WORD[s.diagnosis]}` : ''}
                    </span>
                  </span>
                  {s.virtual && (
                    <span className="mt-0.5 flex items-center gap-1 pl-4 text-caption text-twin">
                      <span aria-hidden="true">{VIRTUAL_GLYPH}</span> Virtual value in use
                    </span>
                  )}
                  <span className="num mt-1 block pl-4 text-data-sm text-text-mid">{valueLine(s)}</span>
                  <span className="num block pl-4 text-data-sm text-text-dim">
                    {residualLine(s)} · threshold {thresholdText(s, speed)}
                  </span>
                </button>
              </li>
            );
          })}
        </ul>
      )}
      <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2 text-caption text-text-dim">
        <span>Select a channel to inspect it.</span>
        <button
          type="button"
          data-lamp-row
          aria-pressed={lampFilter === lamp}
          onClick={() => set({ lampFilter: lampFilter === lamp ? null : lamp })}
          className="h-7 rounded-control px-2 text-caption font-medium text-text-mid hover:bg-surface-2 hover:text-text-hi"
        >
          {lampFilter === lamp ? 'Clear alarm filter' : 'Filter alarms by this lamp'}
        </button>
      </div>
    </Popover>
  );
}
