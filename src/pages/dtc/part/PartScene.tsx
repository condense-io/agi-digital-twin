/** The R3F scene of the part view: studio light, floor, the car, camera controls, framing, turntable and the effects bridge. */
import { useCallback, useEffect, useRef, useState } from 'react';
import { useFrame, useThree } from '@react-three/fiber';
import { CameraControls, CameraControlsImpl, Grid } from '@react-three/drei';
import * as THREE from 'three';
import { restPose } from '@/core/pose';
import type { EffectSpan, EffectTone, PartId } from '@/story/contracts';
import { applyPose, VehicleModel, type CarModelId, type CarRig, type VehicleModelStatus } from '@/three/car';
import { partAnchorLocal } from '@/three/car/partAnchor';
import { Studio } from '@/three/env/Studio';
import { createEffectsLayer } from '@/three/twin/effects';
import type { EffectsFrame, EffectsLayer } from '@/three/twin/effectsApi';
import { TOKENS } from '@/ui/tokens';
import { CAMERA_LIMITS, cameraPose, DEFAULT_POSE, PART_VIEW } from '../partView';
import { PartMarker } from './PartMarker';

export interface PartSceneProps {
  part: PartId | null;
  effects: readonly EffectSpan[];
  tone: EffectTone;
  model: CarModelId;
  xray: boolean;
  turntable: boolean;
  frameSeq: number;
  reduced: boolean;
  arEl: HTMLElement | null;
  onControls(c: CameraControlsImpl | null): void;
  onModelStatus(s: VehicleModelStatus): void;
  onUserControl(): void;
}

const REST = restPose({ hover: 0 });
const TMP = new THREE.Vector3();
const TURN_RAD_S = 0.1;
const TURN_DELAY_S = 1.5;
const NOOP = () => {};

export function PartScene({ part, effects, tone, model, xray, turntable, frameSeq, reduced, arEl, onControls, onModelStatus, onUserControl }: PartSceneProps) {
  const scene = useThree((s) => s.scene);
  const invalidate = useThree((s) => s.invalidate);
  const size = useThree((s) => s.size);
  const controls = useRef<CameraControlsImpl>(null);
  const layer = useRef<EffectsLayer | null>(null);
  const selStart = useRef(0);
  const frame = useRef<EffectsFrame | null>(null);
  const world = useState(() => new THREE.Group())[0];
  const [rig, setRig] = useState<CarRig | null>(null);
  const onRig = useCallback((r: CarRig) => {
    applyPose(r, REST, 0);
    setRig(r);
  }, []);
  const wide = size.width / Math.max(1, size.height) >= 1.2;

  // controls: rotate and dolly only; the part stays the pivot
  useEffect(() => {
    const c = controls.current;
    if (!c) return;
    const A = CameraControlsImpl.ACTION;
    c.mouseButtons.left = A.ROTATE;
    c.mouseButtons.middle = A.DOLLY;
    c.mouseButtons.right = A.ROTATE;
    c.mouseButtons.wheel = A.DOLLY;
    c.touches.one = A.TOUCH_ROTATE;
    c.touches.two = A.TOUCH_DOLLY;
    c.touches.three = A.NONE;
    c.minDistance = CAMERA_LIMITS.minDistance;
    c.maxDistance = CAMERA_LIMITS.maxDistance;
    c.minPolarAngle = CAMERA_LIMITS.minPolarAngle;
    c.maxPolarAngle = CAMERA_LIMITS.maxPolarAngle;
    c.dollySpeed = 0.6;
    c.smoothTime = 0.25;
    onControls(c);
    return () => onControls(null);
  }, [onControls]);

  // the effects layer: a no-op until it draws; the fallback marker covers the gap
  useEffect(() => {
    const l = createEffectsLayer({ scene, world, setObstacles: NOOP, invalidate });
    l.setDom(arEl);
    layer.current = l;
    invalidate();
    return () => {
      l.setDom(null);
      l.dispose();
      layer.current = null;
    };
  }, [scene, world, invalidate, arEl]);

  // frame the part (or the whole car)
  useEffect(() => {
    const c = controls.current;
    if (!rig || !c) return;
    const animate = !reduced;
    if (!part) {
      void c.setLookAt(...DEFAULT_POSE.position, ...DEFAULT_POSE.target, animate);
    } else {
      rig.root.updateMatrixWorld(true);
      partAnchorLocal(part, rig, TMP);
      rig.body.localToWorld(TMP);
      const aspect = wide ? 1.6 : 0.9;
      const p = cameraPose([TMP.x, TMP.y, TMP.z], PART_VIEW[part], aspect);
      void c.setLookAt(p.position[0], p.position[1], p.position[2], p.target[0], p.target[1], p.target[2], animate);
    }
    selStart.current = performance.now() / 1000;
    invalidate();
  }, [part, rig, frameSeq, wide, reduced, invalidate]);

  useEffect(() => {
    invalidate();
  }, [xray, model, rig, effects, invalidate]);
  useEffect(() => {
    if (turntable && !reduced) invalidate();
  }, [turntable, reduced, invalidate]);

  useFrame((state, dt) => {
    const now = performance.now() / 1000;
    if (turntable && !reduced && controls.current) {
      if (now - selStart.current >= TURN_DELAY_S) void controls.current.rotate(TURN_RAD_S * Math.min(dt, 0.1), 0, false);
      invalidate();
    }
    const l = layer.current;
    if (l) {
      const f = (frame.current ??= {
        t: 0,
        now: 0,
        reduced: false,
        inCabin: false,
        rig: null,
        camera: state.camera as THREE.PerspectiveCamera,
        width: 0,
        height: 0,
        focusPart: null,
      });
      f.t = now - selStart.current;
      f.now = now;
      f.reduced = reduced;
      f.inCabin = false;
      f.rig = rig;
      f.camera = state.camera as THREE.PerspectiveCamera;
      f.width = state.size.width;
      f.height = state.size.height;
      f.focusPart = null;
      l.update(effects, f);
    }
  });

  return (
    <>
      <color attach="background" args={[TOKENS.void]} />
      <Studio />
      <mesh rotation-x={-Math.PI / 2} position={[0, -0.002, 0]}>
        <circleGeometry args={[7, 64]} />
        <meshStandardMaterial color={TOKENS.base} roughness={0.95} metalness={0} />
      </mesh>
      <Grid
        args={[14, 14]}
        position={[0, 0.001, 0]}
        cellSize={0.25}
        cellThickness={0.6}
        cellColor={TOKENS.lineSubtle}
        sectionSize={1}
        sectionThickness={1}
        sectionColor={TOKENS.lineStrong}
        fadeDistance={12}
        fadeStrength={1.5}
      />
      <primitive object={world}>
        <VehicleModel model={model} variant="physical" xray={xray ? 1 : 0} onRig={onRig} onStatus={onModelStatus} />
      </primitive>
      {part && rig ? <PartMarker part={part} rig={rig} tone={tone} arEl={arEl} /> : null}
      <CameraControls ref={controls} makeDefault onControlStart={onUserControl} />
    </>
  );
}
