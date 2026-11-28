import { useCallback, useEffect, useRef } from 'react';
import * as THREE from 'three';
import { Canvas, useFrame, useThree } from '@react-three/fiber';
import { PerformanceMonitor } from '@react-three/drei';
import { VehicleModel, type CarRig, type VehicleModelStatus } from '@/three/car';
import { PostFX } from '@/three/env/PostFX';
import { Studio } from '@/three/env/Studio';
import { effectiveModel, useTwinUi, type Tier } from '@/pages/twin/store';
import type { TwinRuntime } from './runtime';

const GL = {
  antialias: false,
  alpha: false,
  stencil: false,
  powerPreference: 'high-performance' as const,
  toneMapping: THREE.NeutralToneMapping,
  outputColorSpace: THREE.SRGBColorSpace,
};
const CAMERA = { fov: 38, near: 0.1, far: 3200, position: [7, 2.2, 9] as [number, number, number] };
const DPR: Record<Tier, [number, number]> = { high: [1, 1.75], medium: [1, 1.25], low: [1, 1] };
const TIERS: Tier[] = ['low', 'medium', 'high'];

/** The ONE SceneDriver: the only useFrame in the twin that ticks the simulation. */
function SceneDriver({ rt }: { rt: TwinRuntime }) {
  useFrame((_, delta) => rt.frame(delta));
  return null;
}

function SceneRoot({ rt }: { rt: TwinRuntime }) {
  const gl = useThree((s) => s.gl);
  const scene = useThree((s) => s.scene);
  const camera = useThree((s) => s.camera);
  const invalidate = useThree((s) => s.invalidate);
  const size = useThree((s) => s.size);
  const model = useTwinUi(effectiveModel);
  // the rigs swap in place (q1 first, then the glTF once loaded): hand each one to the runtime in the commit
  const onPhysical = useCallback((r: CarRig) => rt.setRig('physical', r), [rt]);
  const onGhost = useCallback((r: CarRig) => rt.setRig('ghost', r), [rt]);
  const onStatus = useCallback((st: VehicleModelStatus) => useTwinUi.getState().set({ modelStatus: st }), []);

  useEffect(() => {
    rt.attachThree(gl, scene, camera as THREE.PerspectiveCamera, invalidate);
    return () => rt.detachThree();
  }, [rt, gl, scene, camera, invalidate]);

  useEffect(() => () => rt.setRigs(null, null), [rt]);

  useEffect(() => {
    rt.size.w = size.width;
    rt.size.h = size.height;
    invalidate();
  }, [rt, size, invalidate]);

  return (
    <>
      <primitive object={rt.world}>
        <VehicleModel model={model} variant="physical" onRig={onPhysical} onStatus={onStatus} />
        <VehicleModel model={model} variant="ghost" onRig={onGhost} />
      </primitive>
      <SceneDriver rt={rt} />
    </>
  );
}

/** A quality step changes the canvas resolution: never twice within this long, and never sooner after a camera move. */
const TIER_HOLD_MS = 15000;
const TIER_SETTLE_MS = 2500;

function Monitor({ rt }: { rt: TwinRuntime }) {
  const tierLocked = useTwinUi((s) => s.tierLocked);
  const last = useRef({ change: performance.now(), moving: 0 });
  if (tierLocked) return null;
  // Hysteresis: a step down needs a quiet camera (an automatic shot change must only move the camera, never
  // resize the canvas under it) and 15 s since the previous step; a step up waits twice as long.
  const step = (d: number) => {
    const { tier, tierLocked: locked, set } = useTwinUi.getState();
    if (locked) return;
    const now = performance.now();
    const l = last.current;
    if (rt.director.inFlight) l.moving = now;
    if (rt.director.inFlight || now - l.moving < TIER_SETTLE_MS) return;
    if (now - l.change < (d > 0 ? 2 * TIER_HOLD_MS : TIER_HOLD_MS)) return;
    const i = Math.max(0, Math.min(TIERS.length - 1, TIERS.indexOf(tier) + d));
    if (TIERS[i] === tier) return;
    l.change = now;
    set({ tier: TIERS[i]! });
  };
  return (
    <PerformanceMonitor
      ms={300}
      iterations={8}
      flipflops={4}
      bounds={(r) => [Math.min(48, r * 0.75), Math.min(57, r * 0.93)]}
      onDecline={() => step(-1)}
      onIncline={() => step(1)}
      onFallback={() => {
        // the last resort also waits for a still camera before it changes the resolution
        const apply = () => (rt.director.inFlight ? window.setTimeout(apply, 500) : useTwinUi.getState().set({ tier: 'low', tierLocked: true }));
        apply();
      }}
    />
  );
}

export interface TwinSceneProps {
  rt: TwinRuntime;
  playing: boolean;
}

/** One WebGL2 canvas: cyber environment, the two rigs, hotspots, director-driven camera, post FX. */
export default function TwinScene({ rt, playing }: TwinSceneProps) {
  const tier = useTwinUi((s) => s.tier);
  return (
    <Canvas
      className="!absolute inset-0"
      dpr={DPR[tier]}
      gl={GL}
      camera={CAMERA}
      frameloop={playing ? 'always' : 'demand'}
      onCreated={({ gl }) => {
        gl.toneMapping = THREE.NeutralToneMapping;
        gl.outputColorSpace = THREE.SRGBColorSpace;
      }}
    >
      <SceneRoot rt={rt} />
      <Studio />
      <PostFX tier={tier} />
      {playing && <Monitor rt={rt} />}
    </Canvas>
  );
}
