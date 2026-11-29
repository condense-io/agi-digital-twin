/** Rules the security stories learn (feedback learning) or update. Each id is new to BASE_RULEBOOK. */
import type { EdgeRule } from '@/story/contracts';

export const RULE_E_IDS_06: EdgeRule = {
  id: 'E-IDS-06',
  version: 1,
  title: 'Unknown identifier from the infotainment port',
  scope: 'can',
  condition: 'An ID outside the bus database from the infotainment gateway port, 3 frames within 1 s',
  action: 'Isolate the infotainment port at once and alert the cloud',
  severity: 'critical',
  origin: 'learned',
};

export const RULE_E_ECU_01_V2: EdgeRule = {
  id: 'E-ECU-01',
  version: 2,
  title: 'Unsigned calibration change',
  scope: 'log',
  condition: 'An ECU parameter changed without a signed update, or any diagnostic write from the infotainment unit',
  action: 'Restore the last signed value; quarantine the file; end the diagnostic session',
  severity: 'critical',
  origin: 'learned',
};

export const RULE_E_IDS_07: EdgeRule = {
  id: 'E-IDS-07',
  version: 1,
  title: 'Known malicious dongle fingerprint',
  scope: 'can',
  condition: 'Tester address 0xF1 with the X-17 session sequence on the OBD-II port',
  action: 'Keep the OBD-II port read-only from start-up and alert the cloud',
  severity: 'warning',
  origin: 'learned',
};

export const RULE_E_IDS_08: EdgeRule = {
  id: 'E-IDS-08',
  version: 1,
  title: 'Fingerprint drift on a safety-critical identifier',
  scope: 'can',
  condition: 'Clock skew on 0x1A0 more than 20 ppm from its trusted value for 0.2 s',
  action: 'Distrust the frames at once, before bus-off completes, and alert the cloud',
  severity: 'critical',
  origin: 'learned',
};

export const RULE_E_IDS_09: EdgeRule = {
  id: 'E-IDS-09',
  version: 1,
  title: 'Remote management from an untrusted address',
  scope: 'log',
  condition: 'A modem management session from an address outside the trusted backend list',
  action: 'Drop the session, restrict the telematics unit and alert the cloud',
  severity: 'critical',
  origin: 'learned',
};

export const RULE_E_IDS_10: EdgeRule = {
  id: 'E-IDS-10',
  version: 1,
  title: 'Charge current above the request',
  scope: 'can',
  condition: 'Measured charge current more than 10 % above the requested current for 100 ms',
  action: 'Open the charge contactors and isolate the charging controller',
  severity: 'critical',
  origin: 'learned',
};

export const RULE_E_ADAS_02: EdgeRule = {
  id: 'E-ADAS-02',
  version: 1,
  title: 'Radar ghost-target burst',
  scope: 'signal',
  channels: ['radar.tgt', 'camera.fc'],
  condition: '3 or more radar targets appear inside the field of view in one cycle with zero relative speed',
  action: 'Ignore the burst unless the camera confirms it; warn the driver',
  severity: 'critical',
  origin: 'learned',
};
