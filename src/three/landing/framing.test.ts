import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { CAR_HULL, FAILURE_SHOTS, LINK_LANE, MODEL_LANE, TWIN_SHOTS, cameraPose, resolveShot, type CameraPose } from './shots';
import { createLook, emptyFrame, beatLook, stageFrame, type Look } from './choreo';
import { CALLOUT_ROOM, GATE_CLEAR, GUTTER, LABEL_INSET, STAGE_INSET, TAG_ROOM, gap, inset, intersects, placeLabel, rect, safeRegion, toNdc, type Rect } from './layout';
import { beatContent, fitShot } from './fit';

/**
 * Screen-space checks of the stage-region contract (UI spec §4.4, §4.8) with the director's own camera math:
 * the subject is framed inside its section's stage slot, which never overlaps the copy column, so the car
 * cannot sit behind text; the open-loop model car (its own lane, drifting back and weaving) never overlaps
 * the solid car; the twin story's tags find room inside the stage. The slots follow the CSS region grid
 * (landing.css .l-frame, index.css layout variables); the Playwright audit measures the real DOM.
 */
const VIEWS = [
  { name: '1440×900', w: 1440, h: 900, narrow: false },
  { name: '1280×720', w: 1280, h: 720, narrow: false },
  { name: '1024×768', w: 1024, h: 768, narrow: false },
  { name: '390×844', w: 390, h: 844, narrow: true },
] as const;

const HEADER = 56;

/** The region grid in px: the stage slot (`rail` px of rail under it from 1024 px) and the copy column. */
function grid(w: number, h: number, rail = 0): { stage: Rect; copy: Rect } {
  const margin = w >= 1440 ? (w - 1440) / 2 + 56 : w >= 1280 ? 56 : w >= 1024 ? 40 : w >= 640 ? 32 : 20;
  const gutter = w >= 1280 ? 48 : w >= 1024 ? 32 : 24;
  if (w >= 1024) {
    const copyW = ((w - 2 * margin - gutter) * 5) / 12;
    return { stage: rect(margin + copyW + gutter, HEADER, w - margin, h - 40 - rail), copy: rect(margin, HEADER, margin + Math.min(copyW, 520), h - 40) };
  }
  const band = w >= 768 ? Math.max(320, 0.48 * h) : Math.max(280, 0.42 * h);
  return { stage: rect(margin, HEADER, w - margin, HEADER + band), copy: rect(margin, HEADER + band + gutter, w - margin, h - 24) };
}

const cam = new THREE.PerspectiveCamera();
const v = new THREE.Vector3();
const pose = {} as CameraPose;
const root = new THREE.Object3D();

function frame(look: Look, w: number, h: number) {
  cameraPose(look, w / h, look.az, look.el, 1, pose);
  cam.position.set(pose.px, pose.py, pose.pz);
  cam.lookAt(pose.tx, pose.ty, pose.tz);
  cam.fov = pose.fov;
  cam.aspect = w / h;
  cam.near = 0.1;
  cam.far = 900;
  cam.updateProjectionMatrix();
  cam.projectionMatrix.elements[8] = pose.shiftX;
  cam.projectionMatrix.elements[9] = pose.shiftY;
  cam.updateMatrixWorld();
}

function hull(x: number, z: number, yaw: number, w: number, h: number): Rect {
  root.position.set(x, 0, z);
  root.rotation.set(0, yaw, 0);
  root.updateMatrixWorld();
  const r = rect(Infinity, Infinity, -Infinity, -Infinity);
  for (const p of CAR_HULL) {
    v.set(p[0], p[1], p[2]).applyMatrix4(root.matrixWorld).project(cam);
    const px = ((v.x + 1) / 2) * w;
    const py = ((1 - v.y) / 2) * h;
    r.x0 = Math.min(r.x0, px);
    r.x1 = Math.max(r.x1, px);
    r.y0 = Math.min(r.y0, py);
    r.y1 = Math.max(r.y1, py);
  }
  return r;
}

/** As the director frames a beat: the stage slot inset by STAGE_INSET (tag room on top), carved around the copy. */
function framed(shot: (typeof TWIN_SHOTS)[number], section: 'twin' | 'failures', index: number, w: number, h: number, narrow: boolean, slot: Rect, copy: Rect, room: number) {
  // the pair shot keeps tag room below as well; fault (callout) beats keep room for the chip under the car
  const below = section === 'twin' && index === 1 ? room : section === 'failures' ? CALLOUT_ROOM : 0;
  const region = safeRegion(inset(slot, STAGE_INSET, room, below), w, h, HEADER, 0, [copy], GUTTER);
  const look = createLook();
  resolveShot(shot, narrow, look, toNdc(region, w, h));
  fitShot(look, beatContent(section, index), region, w, h, 0.06);
  return look;
}

const within = (r: Rect, s: Rect, tol = 1) => r.x0 >= s.x0 - tol && r.y0 >= s.y0 - tol && r.x1 <= s.x1 + tol && r.y1 <= s.y1 + tol;

describe('the region grid keeps copy and stage apart', () => {
  for (const V of VIEWS) {
    it(`at ${V.name}: the stage slot never touches the copy column`, () => {
      const { stage, copy } = grid(V.w, V.h, V.narrow ? 0 : 16);
      expect(intersects(stage, copy)).toBe(false);
      expect(stage.y0).toBeGreaterThanOrEqual(HEADER);
      expect(stage.x1).toBeLessThanOrEqual(V.w);
    });
  }
});

describe('twin story framing (screen space)', () => {
  for (const V of VIEWS) {
    // the legend sits in the rail under the stage from 1024 px
    const { stage, copy } = grid(V.w, V.h, V.narrow ? 0 : 16);

    it(`Model beat at ${V.name}: two lanes inside the stage, never overlapping, tags inside the stage`, () => {
      const look = framed(TWIN_SHOTS[1]!, 'twin', 1, V.w, V.h, V.narrow, stage, copy, TAG_ROOM);
      frame(look, V.w, V.h);
      const solid = hull(0, 0, 0, V.w, V.h);
      // sample the whole open-loop drift (0 → −2 m), the weave and its heading
      const st = createLook();
      beatLook('twin', 1, false, st);
      const f = emptyFrame();
      let worst = Infinity;
      const bounds = inset(stage, LABEL_INSET);
      for (let t = 0; t <= 20; t += 0.1) {
        stageFrame('twin', 1, st, { t, seq: 0, card: [0, 0, 0, 0, 0], model: t }, false, false, f);
        const m = hull(f.model.dx, f.model.dz, f.model.yaw, V.w, V.h);
        worst = Math.min(worst, gap(solid, m));
        expect(within(m, stage)).toBe(true);
        expect(intersects(m, copy)).toBe(false);
      }
      // the gate shows the model only past GATE_CLEAR[1] px: it must be fully visible all beat long
      expect(worst).toBeGreaterThanOrEqual(GATE_CLEAR[1]);
      expect(within(solid, stage)).toBe(true);
      expect(intersects(solid, copy)).toBe(false);
      // the lanes stay a lane and a half apart in the world, too
      expect(MODEL_LANE - 2 * 0.92).toBeGreaterThan(2.6);
      // both car tags (about 130 × 26 px) find a spot inside the stage, clear of both cars and each other
      const model = hull(f.model.dx, f.model.dz, f.model.yaw, V.w, V.h);
      const avoid: Rect[] = [solid, model];
      for (const car of [model, solid]) {
        const out = rect(0, 0, 0, 0);
        const spot = placeLabel(car, 130, 26, avoid, bounds, 'none', out);
        expect(spot, `tag at ${V.name}`).not.toBe('none');
        expect(within(out, bounds, 0)).toBe(true);
        avoid.push(out);
      }
    });

    for (const index of [0, 2]) {
      it(`${index === 0 ? 'Physical' : 'Twin'} beat at ${V.name}: the car is inside the stage, clear of the copy`, () => {
        const look = framed(TWIN_SHOTS[index]!, 'twin', index, V.w, V.h, V.narrow, stage, copy, TAG_ROOM);
        frame(look, V.w, V.h);
        const solid = hull(0, 0, 0, V.w, V.h);
        expect(within(solid, stage)).toBe(true);
        expect(intersects(solid, copy)).toBe(false);
      });
    }
  }
});

describe('link-degradation card (screen space)', () => {
  for (const V of VIEWS) {
    it(`at ${V.name}: the twin's lane and the frozen car stay inside the stage and never overlap, all loop long`, () => {
      // from 1280 × 800 the five cards run as a track in the rail (about 400 px) under the stage
      const rail = V.w >= 1280 && V.h >= 800 ? 401 : 0;
      const { stage, copy } = grid(V.w, V.h, rail);
      const look = framed(FAILURE_SHOTS[4]!, 'failures', 4, V.w, V.h, V.narrow, stage, copy, 0);
      frame(look, V.w, V.h);
      // the loop as the stage plays it: the twin settles in its lane, the measured car freezes and drops back
      const st = createLook();
      beatLook('failures', 4, false, st);
      expect(st.twinDx).toBe(LINK_LANE);
      const f = emptyFrame();
      let worst = Infinity;
      for (let t = 0; t <= 6.6; t += 0.05) {
        stageFrame('failures', 4, st, { t, seq: 0, card: [0, 0, 0, 0, t], model: 0 }, false, false, f);
        const ghost = hull(f.twin.dx, f.twin.dz, 0, V.w, V.h);
        const solid = hull(0, f.fault.staleLag, 0, V.w, V.h);
        worst = Math.min(worst, gap(solid, ghost));
        for (const r of [ghost, solid]) {
          expect(within(r, stage)).toBe(true);
          expect(intersects(r, copy)).toBe(false);
        }
      }
      expect(worst).toBeGreaterThanOrEqual(GATE_CLEAR[1]);
    });
  }
});
