import type { ComponentType } from 'react';
import type { DtcSimHook } from '@/story/contracts';
import type { SimClock } from './clock';
import BusSilence from './diagrams/BusSilence';
import CellImbalance from './diagrams/CellImbalance';
import ContactorWeld from './diagrams/ContactorWeld';
import CoolantLoop from './diagrams/CoolantLoop';
import DcdcOutput from './diagrams/DcdcOutput';
import LvSag from './diagrams/LvSag';
import PackAgeing from './diagrams/PackAgeing';
import PackThermal from './diagrams/PackThermal';
import TcuLink from './diagrams/TcuLink';

const DIAGRAMS: Readonly<Record<DtcSimHook, ComponentType<{ clock: SimClock }>>> = {
  'cell-imbalance': CellImbalance,
  'contactor-weld': ContactorWeld,
  'coolant-loop': CoolantLoop,
  'dcdc-output': DcdcOutput,
  'bus-silence': BusSilence,
  'pack-thermal': PackThermal,
  'pack-ageing': PackAgeing,
  'lv-sag': LvSag,
  'tcu-link': TcuLink,
};

/** The SVG diagram of a clock's hook. Mount it with key={clock.model.code}. */
export function SimDiagram({ clock }: { clock: SimClock }) {
  const D = DIAGRAMS[clock.model.hook];
  return <D clock={clock} />;
}
