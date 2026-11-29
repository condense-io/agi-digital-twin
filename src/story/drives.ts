/**
 * Base drives a story runs on: existing, fault-free vehicle scenarios (src/core/scenarios.ts), always loaded with
 * their scripted faults OFF, so the story alone decides what goes wrong.
 */
import { scenarioInfo } from '@/core/scenarios';
import type { DriveKey } from './contracts';

export interface DriveInfo {
  key: DriveKey;
  /** the vehicle scenario id the base simulation loads */
  scenarioId: string;
  label: string;
  durationS: number;
  note: string;
}

const drive = (key: DriveKey, scenarioId: string, label: string, note: string): DriveInfo => ({
  key,
  scenarioId,
  label,
  durationS: scenarioInfo(scenarioId).durationS,
  note,
});

export const STORY_DRIVES: Readonly<Record<DriveKey, DriveInfo>> = {
  city: drive('city', 'city-breakers', 'City run', 'Urban route at night: speed breakers, humps, two stops and indicated turns.'),
  'city-hot': drive('city-hot', 'coolant-flow-sensor', 'Hot city run', 'The same city route on a 41 °C afternoon; the battery pump runs near full duty.'),
  traffic: drive('traffic', 'stop-go', 'Stop-and-go traffic', 'A 0–25 km/h queue with many stops and two turns.'),
  'test-lane': drive('test-lane', 'hard-brake', 'Test lane', 'A straight lane with a gentle and a firm stop: the end-of-line test track.'),
  parking: drive('parking', 'park-reverse', 'Parking bay', 'Down the aisle, reverse into bay P7, park and switch off: charging and OTA installs.'),
};

export const DRIVE_KEYS: readonly DriveKey[] = ['city', 'city-hot', 'traffic', 'test-lane', 'parking'] as const;
