/**
 * Channel-health grouping (user feedback: "categorised by device / class"). Channels are grouped by subsystem /
 * device class, or by the warning lamp they feed (the one lamp table, src/core/lamps.ts). Pure; unit-tested.
 */
import { TELL_TALES, type Health, type SensorGroup, type SensorReading, type TellTaleId } from '@/core/contracts';
import { lampsOfSensor } from '@/core/lamps';
import { TELL_TALE_NAME } from '@/ui/tellTaleGlyphs';
import { HEALTH_RANK, worstHealth } from '@/ui/health';
import { HEALTH_WORD } from './names';

export type DeviceClass = 'chassis' | 'tyres' | 'inertial' | 'powertrain' | 'battery' | 'thermal' | 'body' | 'adas' | 'navigation' | 'lowVoltage' | 'environment' | 'link';

export const CLASS_ORDER: readonly DeviceClass[] = ['chassis', 'tyres', 'inertial', 'powertrain', 'battery', 'thermal', 'body', 'adas', 'navigation', 'lowVoltage', 'environment', 'link'];

export const CLASS_NAME: Record<DeviceClass, string> = {
  chassis: 'Chassis',
  tyres: 'Tyres',
  inertial: 'Inertial',
  powertrain: 'Powertrain',
  battery: 'Battery and HV',
  thermal: 'Thermal',
  body: 'Body and lamps',
  adas: 'Parking and ADAS',
  navigation: 'Navigation',
  lowVoltage: 'Low voltage',
  environment: 'Environment',
  link: 'Telemetry link',
};

const FALLBACK: Record<SensorGroup, DeviceClass> = {
  chassis: 'chassis',
  imu: 'inertial',
  powertrain: 'powertrain',
  battery: 'battery',
  body: 'body',
  gnss: 'navigation',
  tpms: 'tyres',
  adas: 'adas',
  link: 'link',
};

/**
 * The device class of a channel: Chassis (wheel speed, ride height, steering, brake), Tyres, Inertial (IMU axes),
 * Powertrain (motor, inverter, pedals, gear), Battery and HV (BMS, cell min / max, isolation), Thermal (every
 * temperature and the coolant loop), Body and lamps, Parking and ADAS (ultrasonic, camera, radar), Navigation
 * (GNSS), Low voltage (12 V), Environment (ambient), Telemetry link. Temperatures are recognised by their unit,
 * so a live feed's "bms.pack" (battery temperature) lands in Thermal while the simulator's (pack current) is HV.
 */
export function deviceClass(id: string, group: SensorGroup, unit = ''): DeviceClass {
  if (id === 'amb.temp') return 'environment';
  if (id === 'lv.batt') return 'lowVoltage';
  if (id === 'link') return 'link';
  if (id.startsWith('tpms.')) return 'tyres';
  if (id.startsWith('gnss')) return 'navigation';
  if (id.startsWith('uss.') || id.startsWith('camera') || id.startsWith('radar')) return 'adas';
  if (id.startsWith('lamp.')) return 'body';
  if (id === 'imu' || id.startsWith('imu.')) return 'inertial';
  if (unit === '°C' || id.startsWith('cool.')) return 'thermal';
  if (id.startsWith('bms.') || id.startsWith('hv.')) return 'battery';
  if (id === 'motor' || id.startsWith('motor.') || id.startsWith('inverter') || id.startsWith('inv.') || id.startsWith('pedal.') || id === 'gear') return 'powertrain';
  if (id.startsWith('ws.') || id.startsWith('rh.') || id === 'sas' || id === 'brake' || id.startsWith('veh.') || id.startsWith('speed.') || id.startsWith('susp.')) return 'chassis';
  return FALLBACK[group] ?? 'chassis';
}

export type GroupBy = 'subsystem' | 'lamp';

export interface ChannelGroup {
  key: string;
  name: string;
  members: SensorReading[];
  worst: Health;
  /** has an Alarm or Pending channel: opens by itself */
  hot: boolean;
  counts: { alarm: number; pending: number; stale: number; noData: number; virtual: number };
}

const NO_LAMP = 'none';

function summarise(key: string, name: string, members: SensorReading[]): ChannelGroup {
  const counts = { alarm: 0, pending: 0, stale: 0, noData: 0, virtual: 0 };
  for (const m of members) {
    if (m.health === 'ALARM') counts.alarm++;
    else if (m.health === 'PENDING') counts.pending++;
    else if (m.health === 'STALE') counts.stale++;
    else if (m.health === 'NO_DATA') counts.noData++;
    if (m.virtual) counts.virtual++;
  }
  // worst first inside a group, then the simulation's own order
  const sorted = members.map((m, i) => ({ m, i })).sort((a, b) => HEALTH_RANK[b.m.health] - HEALTH_RANK[a.m.health] || a.i - b.i).map((x) => x.m);
  return { key, name, members: sorted, worst: worstHealth(members.map((m) => m.health)), hot: counts.alarm + counts.pending > 0, counts };
}

/** Channels grouped by subsystem (device class) or by the warning lamp they feed; empty groups are left out. */
export function groupChannels(sensors: readonly SensorReading[], by: GroupBy): ChannelGroup[] {
  if (by === 'lamp') {
    const byLamp = new Map<string, SensorReading[]>();
    for (const s of sensors) {
      const lamps = lampsOfSensor(s.id);
      for (const l of lamps.length ? lamps : [NO_LAMP]) {
        const list = byLamp.get(l) ?? [];
        list.push(s);
        byLamp.set(l, list);
      }
    }
    const keys = [...TELL_TALES.filter((l) => byLamp.has(l)), ...(byLamp.has(NO_LAMP) ? [NO_LAMP] : [])];
    return keys.map((k) => summarise(k, k === NO_LAMP ? 'No warning lamp' : TELL_TALE_NAME[k as TellTaleId], byLamp.get(k)!));
  }
  const byClass = new Map<DeviceClass, SensorReading[]>();
  for (const s of sensors) {
    const c = deviceClass(s.id, s.group, s.unit);
    const list = byClass.get(c) ?? [];
    list.push(s);
    byClass.set(c, list);
  }
  return CLASS_ORDER.filter((c) => byClass.has(c)).map((c) => summarise(c, CLASS_NAME[c], byClass.get(c)!));
}

/** "14 channels · 1 alarm · 1 virtual" */
export function countsText(g: ChannelGroup): string {
  const c = g.counts;
  const n = g.members.length;
  const parts = [`${n} ${n === 1 ? 'channel' : 'channels'}`];
  if (c.alarm) parts.push(`${c.alarm} ${c.alarm === 1 ? 'alarm' : 'alarms'}`);
  if (c.pending) parts.push(`${c.pending} pending`);
  if (c.stale) parts.push(`${c.stale} stale`);
  if (c.noData) parts.push(`${c.noData} ${HEALTH_WORD.NO_DATA.toLowerCase()}`);
  if (c.virtual) parts.push(`${c.virtual} virtual`);
  return parts.join(' · ');
}

/**
 * Which groups are open: the viewer's own choice wins; otherwise a group opens while it holds an Alarm or Pending
 * channel or the selected channel. A group that has just turned hot drops the viewer's old "closed" choice, so a
 * new alarm is never hidden in a group collapsed earlier.
 */
export function openGroups(groups: readonly ChannelGroup[], chosen: Readonly<Record<string, boolean>>, selected: string | null): Set<string> {
  const open = new Set<string>();
  for (const g of groups) {
    const auto = g.hot || (!!selected && g.members.some((m) => m.id === selected));
    if (chosen[g.key] ?? auto) open.add(g.key);
  }
  return open;
}
