/**
 * The factory edge rulebook every story starts from (REQUIREMENTS "Edge rulebook, updatable from the cloud").
 * Stories add their own factory rules through StoryDef.rules and change the book over
 * time with RulebookChange events (cloud pushes, feedback learning).
 */
import type { EdgeRule, Rulebook } from './contracts';

const R = (r: Omit<EdgeRule, 'version' | 'origin'> & Partial<Pick<EdgeRule, 'version' | 'origin'>>): EdgeRule => ({ version: 1, origin: 'factory', ...r });

export const BASE_RULEBOOK: Rulebook = {
  version: '4.2.0',
  rules: [
    R({ id: 'E-THERM-01', title: 'Battery module over temperature', scope: 'signal', channels: ['bms.mod5'], condition: 'Module 5 temperature > 80 °C for 10 s', threshold: { channel: 'bms.mod5', op: '>', value: 80, unit: '°C', forS: 10 }, dtc: 'P0A7E', action: 'Raise battery coolant pump duty to 100 %', severity: 'warning' }),
    R({ id: 'E-THERM-02', title: 'Battery module critical temperature', scope: 'signal', channels: ['bms.mod5'], condition: 'Module 5 temperature > 95 °C for 5 s', threshold: { channel: 'bms.mod5', op: '>', value: 95, unit: '°C', forS: 5 }, dtc: 'P0A7E', action: 'Derate motor current to 60 % until the module is below 80 °C', severity: 'critical' }),
    R({ id: 'E-INV-01', title: 'Inverter cooling performance', scope: 'signal', channels: ['inv.temp', 'motor.temp'], condition: 'Inverter temperature > model + 15 °C for 20 s', dtc: 'P0A93', action: 'Derate motor current and run the drive-unit pump at full duty', severity: 'warning' }),
    R({ id: 'E-CELL-01', title: 'Cell voltage spread', scope: 'signal', channels: ['bms.vmin', 'bms.vmax'], condition: 'Highest minus lowest cell voltage > 0.15 V for 60 s', dtc: 'P0A80', action: 'Limit peak power and widen the balancing window', severity: 'warning' }),
    R({ id: 'E-CELL-02', title: 'Pack capacity below the ageing curve', scope: 'signal', channels: ['bms.vmin', 'bms.vmax'], condition: 'State of health 5 % below the expected curve', dtc: 'P0A7F', action: 'Notify the owner; propose a 90 % daily charge limit', severity: 'advisory' }),
    R({ id: 'E-CONT-01', title: 'Positive contactor stuck closed', scope: 'signal', channels: ['bms.pack', 'hv.iso'], condition: 'HV bus > 60 V 2 s after the positive contactor open command', dtc: 'P0AA1', action: 'Block charging and restart; keep isolation monitoring on', severity: 'critical' }),
    R({ id: 'E-CONT-02', title: 'Negative contactor stuck closed', scope: 'signal', channels: ['bms.pack', 'hv.iso'], condition: 'HV bus > 60 V 2 s after the negative contactor open command', dtc: 'P0AA4', action: 'Block charging and restart; keep isolation monitoring on', severity: 'critical' }),
    R({ id: 'E-LV-01', title: '12 V system voltage low', scope: 'signal', channels: ['lv.batt'], condition: '12 V battery < 11.8 V for 30 s', threshold: { channel: 'lv.batt', op: '<', value: 11.8, unit: 'V', forS: 30 }, dtc: 'P0562', action: 'Shed comfort loads (seat heaters, rear demist, infotainment)', severity: 'warning' }),
    R({ id: 'E-LV-02', title: 'DC/DC converter output low', scope: 'signal', channels: ['lv.batt'], condition: '12 V battery < 12.6 V for 20 s while HV is ready', threshold: { channel: 'lv.batt', op: '<', value: 12.6, unit: 'V', forS: 20 }, dtc: 'P0A94', action: 'Flag the DC/DC converter; shed loads; keep drive-critical modules powered', severity: 'critical' }),
    R({ id: 'E-NET-01', title: 'Battery control module timeout', scope: 'can', condition: 'No BECM message for 500 ms on the powertrain bus', dtc: 'U0111', action: 'Retry the BECM wake-up; open the contactors safely if it stays silent', severity: 'critical' }),
    R({ id: 'E-IDS-01', title: 'Unknown CAN identifier', scope: 'can', condition: 'A frame ID outside the bus database on a powertrain or chassis bus', action: 'Log, rate-limit the source and alert the cloud', severity: 'warning' }),
    R({ id: 'E-IDS-02', title: 'Diagnostic request while driving', scope: 'can', condition: 'A diagnostic service request above 5 km/h from an unknown source', action: 'Gateway blocks OBD writes to safety buses (read-only allowed)', severity: 'critical' }),
    R({ id: 'E-IDS-03', title: 'Bus-off attack pattern', scope: 'can', condition: 'Error-frame spike and a node clock or voltage fingerprint change', action: 'Distrust the node; switch to the twin estimate for its signals', severity: 'critical' }),
    R({ id: 'E-IDS-04', title: 'Telematics unit anomaly', scope: 'log', condition: 'Unexpected outbound connection or process on the telematics unit', action: 'Restrict the telematics unit to the trusted backend', severity: 'critical' }),
    R({ id: 'E-IDS-05', title: 'Charging protocol violation', scope: 'can', condition: 'Charger message out of protocol bounds or an unsafe current request', action: 'Stop charging; isolate the charging controller from the BMS', severity: 'critical' }),
    R({ id: 'E-ADAS-01', title: 'ADAS sensor disagreement', scope: 'signal', channels: ['camera.fc', 'radar.tgt'], condition: 'Camera and radar disagree beyond physical limits for 0.5 s', action: 'Down-weight the affected sensor; hand control back to the driver', severity: 'critical' }),
    R({ id: 'E-ECU-01', title: 'Unsigned calibration change', scope: 'log', condition: 'An ECU parameter changed without a signed update', action: 'Restore the last signed value; quarantine the file', severity: 'critical' }),
  ],
};
