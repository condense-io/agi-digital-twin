import * as THREE from 'three';
import { beforeAll, describe, expect, it } from 'vitest';
import type { Gear, TwinFrame } from '@/core/contracts';
import { frameAt } from '@/core/history';
import { buildScenario, type ScenarioDef } from '@/core/scenarios';
import { FRAME_HZ, runTwin } from '@/core/twin';
import { GEAR_CODE, simulateTruth, type TruthHistory } from '@/core/vehicle';
import { VEHICLE } from '@/core/vehicleSpec';
import type { ShotName } from '@/pages/twin/store';
import { Director, type DirectorInput } from '@/three/twin/director';

/**
 * Camera-director property test through the real chain: synthetic truth (speed noise around 0–2 m/s and
 * gear chatter) → sensors + twin (core ModeMachine: gear debounce and speed hysteresis) → recorded frames →
 * Director (base-shot dwell). Properties: ≤ 1 base-shot change per 2.5 s, and REVERSING is entered
 * exactly when the selected gear has been R for ≥ 0.4 s.
 */

const HZ = 100;
const DURATION = 90;
const GEARS: Gear[] = ['P', 'R', 'N', 'D'];

function mulberry32(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Overwrite a real truth run with noisy creeping speed and a chattering gear selector. */
function chatterTruth(base: TruthHistory, seed: number): TruthHistory {
  const rnd = mulberry32(seed);
  const n = Math.min(base.n, DURATION * HZ + 1);
  const truth = base; // arrays are mutated in place (a fresh truth run per seed)
  const R0 = VEHICLE.wheelRadius;
  const GR = VEHICLE.gearRatio;
  // gear chatter: mostly short blips (< 0.4 s), some holds just around 0.4 s, a few long holds
  const gears = new Uint8Array(n);
  let k = 0;
  let g: Gear = 'D';
  while (k < n) {
    const u = rnd();
    const hold = u < 0.55 ? 0.05 + rnd() * 0.3 : u < 0.8 ? 0.36 + rnd() * 0.12 : 0.8 + rnd() * 3.5;
    const next = GEARS[Math.floor(rnd() * 4)]!;
    g = next === g ? GEARS[(GEARS.indexOf(g) + 1 + Math.floor(rnd() * 3)) % 4]! : next;
    const end = Math.min(n, k + Math.max(1, Math.round(hold * HZ)));
    for (; k < end; k++) gears[k] = GEAR_CODE[g];
  }
  // speed: a slow wander in [0, 2] m/s plus fast jitter (never reversing, so only the gear can trigger R)
  let v = 1;
  let s = truth.s[0]!;
  const spin = [0, 0, 0, 0];
  for (let i = 0; i < n; i++) {
    v += (rnd() - 0.5) * 0.12 + (1 - v) * 0.004;
    v = Math.min(2, Math.max(0, v));
    const vj = Math.min(2, Math.max(0, v + (rnd() - 0.5) * 0.25));
    const prev = i > 0 ? truth.v[i - 1]! : vj;
    truth.v[i] = vj;
    truth.ax[i] = (vj - prev) * HZ;
    s += vj / HZ;
    truth.s[i] = s;
    truth.gear[i] = gears[i]!;
    truth.motorOmega[i] = (vj / R0) * GR;
    truth.motorTorque[i] = 20;
    truth.brakeBar[i] = 0;
    for (let w = 0; w < 4; w++) {
      truth.omega[w]![i] = vj / R0;
      spin[w] = spin[w]! + vj / R0 / HZ;
      truth.spin[w]![i] = spin[w]!;
    }
  }
  return truth;
}

interface Run {
  frames: TwinFrame[];
  shots: { t: number; shot: ShotName }[];
}

function runDirector(frames: TwinFrame[]): { t: number; shot: ShotName }[] {
  const d = new Director();
  const camera = new THREE.PerspectiveCamera(40, 1.6, 0.1, 1000);
  const dt = 1 / FRAME_HZ;
  const out: { t: number; shot: ShotName }[] = [];
  let prev: ShotName | null = null;
  frames.forEach((frame, i) => {
    const now = i * dt;
    const inp: DirectorInput = {
      now,
      dt,
      simT: frame.t,
      playing: true,
      rate: 1,
      frame,
      car: { x: frame.twin.x, y: frame.twin.hover, z: frame.twin.z, yaw: frame.twin.yaw },
      track: null,
      originX: 0,
      originZ: 0,
      aspect: 1.6,
      reduced: false,
      pin: 'auto',
      locked: false,
      focusId: null,
      focusSeq: 0,
      interior: false,
      anchorOf: () => null,
      body: null,
      root: null,
      look: { yaw: 0, pitch: 0, fov: 65 },
      camera,
      controlsTarget: new THREE.Vector3(),
      driftT: now,
    };
    const res = d.update(inp);
    camera.position.copy(res.pos);
    camera.quaternion.copy(res.quat);
    const shot = d.status.shot;
    if (shot !== prev) out.push({ t: now, shot });
    prev = shot;
  });
  return out;
}

describe('camera director under speed noise and gear chatter', () => {
  let def: ScenarioDef;
  const runs: Run[] = [];
  beforeAll(() => {
    def = buildScenario('park-reverse', 1);
    for (const seed of [11, 23, 47, 91]) {
      const truth = chatterTruth(simulateTruth(def), seed);
      const hist = runTwin(def, truth, []);
      const frames: TwinFrame[] = [];
      for (let i = 0; i < Math.min(hist.n, DURATION * FRAME_HZ); i++) frames.push(frameAt(hist, i / FRAME_HZ, null));
      runs.push({ frames, shots: runDirector(frames) });
    }
  }, 120_000);

  it('changes the base shot at most once per 2.5 s', () => {
    for (const r of runs) {
      const changes = r.shots.slice(1); // the first entry is the initial shot
      expect(changes.length).toBeGreaterThanOrEqual(3); // the chatter really does move the director
      for (let i = 1; i < changes.length; i++) expect(changes[i]!.t - changes[i - 1]!.t).toBeGreaterThanOrEqual(2.5 - 1e-9);
      // and every shot it settles on is a base shot of a drive mode (no overlays in this run)
      for (const s of r.shots) expect(['heroFront', 'frontQuarter', 'sideTrack', 'rearQuarter']).toContain(s.shot);
    }
  });

  it('enters REVERSING only after gear R has been held for ≥ 0.4 s, and always by then', () => {
    const frameDt = 1 / FRAME_HZ;
    let entries = 0;
    let longHolds = 0;
    let shortBlips = 0;
    for (const r of runs) {
      const f = r.frames;
      let rStart = -1;
      for (let i = 0; i < f.length; i++) {
        const fr = f[i]!;
        if (fr.gear === 'R') {
          if (rStart < 0) rStart = i;
        } else {
          if (rStart >= 0) {
            const held = (i - rStart) * frameDt;
            if (held < 0.36) shortBlips++;
          }
          rStart = -1;
        }
        const entered = fr.mode === 'REVERSING' && i > 0 && f[i - 1]!.mode !== 'REVERSING';
        if (entered) {
          entries++;
          expect(fr.gear).toBe('R');
          expect(rStart).toBeGreaterThanOrEqual(0);
          expect((i - rStart) * frameDt).toBeGreaterThanOrEqual(0.4 - frameDt - 1e-6);
          expect((i - rStart) * frameDt).toBeLessThanOrEqual(0.4 + 2 * frameDt + 1e-6);
        }
        // any R hold that has lasted 0.45 s must be showing REVERSING by now
        if (rStart >= 0 && (i - rStart) * frameDt >= 0.45) {
          if ((i - rStart) * frameDt < 0.45 + frameDt) longHolds++;
          expect(fr.mode).toBe('REVERSING');
        }
      }
    }
    expect(entries).toBeGreaterThan(0);
    expect(longHolds).toBeGreaterThan(0);
    expect(shortBlips).toBeGreaterThan(0); // short R blips happened and did not trigger REVERSING
  });

  it('reaches the reversing shot once REVERSING has persisted past the dwell', () => {
    const anyRear = runs.some((r) => r.shots.some((s) => s.shot === 'rearQuarter'));
    expect(anyRear).toBe(true);
  });
});
