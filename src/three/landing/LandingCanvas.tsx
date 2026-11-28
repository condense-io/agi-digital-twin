import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Canvas, advance, useThree } from '@react-three/fiber';
import { PerformanceMonitor } from '@react-three/drei';
import * as THREE from 'three';
import { CyberCar, type CarRig } from '@/three/car';
import { TOKENS } from '@/ui/tokens';
import { story } from '@/pages/landing/story';
import { mq } from '@/pages/landing/boot';
import { Floor, Sky, SpeedBump, Stars, type FloorHandle } from './Backdrop';
import { Studio } from './Studio';
import { Effects } from './Effects';
import { Director, type Rigs } from './Director';
import { dottedGhost } from './rigFx';
import { drained, nextIdle, sliced } from './idle';

/** Stable identity: R3F re-applies `gl` props whenever the object changes. */
const GL: Partial<THREE.WebGLRendererParameters> & { toneMapping: THREE.ToneMapping; outputColorSpace: THREE.ColorSpace } = {
  antialias: false, // SMAA in the composer; MSAA on the default framebuffer would be wasted
  alpha: false,
  stencil: false,
  depth: true,
  powerPreference: 'high-performance',
  // the composer tone maps (every tier keeps it), so programs compile once, already in their final form
  toneMapping: THREE.NoToneMapping,
  outputColorSpace: THREE.SRGBColorSpace,
};

const CANVAS_STYLE = { position: 'absolute', inset: 0, pointerEvents: 'none' } as const;

interface Tier {
  dpr: number;
  /** Full post (SMAA + bloom + tone mapping) or tone mapping only. */
  full: boolean;
}

/** Quality tiers, lowest first: tone mapping only at 1×, full post at 1×, then up to the device pixel ratio. */
function qualityTiers(maxDpr: number): Tier[] {
  const tiers: Tier[] = [
    { dpr: 1, full: false },
    { dpr: 1, full: true },
  ];
  const mid = Math.round(((1 + maxDpr) / 2) * 8) / 8;
  if (mid > 1) tiers.push({ dpr: mid, full: true });
  if (maxDpr > mid) tiers.push({ dpr: maxDpr, full: true });
  return tiers;
}

/** Hysteresis for the tier governor (ms). */
const SETTLE = 3000; // after any change, let the new tier be measured before judging it
const CLIMB_AFTER_DROP = 15000; // only climb back after this long without a drop …
const CLIMB_SETTLE = 5000;
const FLIP_WINDOW = 20000; // … and a drop this soon after a climb locks the tier: no flip-flopping

function useReducedMotion(): boolean {
  const [reduced, setReduced] = useState(() => window.matchMedia(mq.reducedMotion).matches);
  useEffect(() => {
    const m = window.matchMedia(mq.reducedMotion);
    const on = () => setReduced(m.matches);
    m.addEventListener('change', on);
    return () => m.removeEventListener('change', on);
  }, []);
  return reduced;
}

/**
 * The landing's single persistent WebGL canvas (async chunk: three, R3F, drei, postprocessing).
 * Shaders compile first (KHR_parallel_shader_compile where available); then a continuous render loop runs
 * while the stage is visible — every motion on it is time-based, so it never starts or stops mid-flight —
 * and parks completely while hidden or covered. With reduced motion nothing animates, so it renders on
 * demand instead.
 */
export default function LandingCanvas({ onReady }: { onReady: () => void }) {
  const maxDpr = useMemo(() => Math.min(1.75, Math.max(1, window.devicePixelRatio || 1)), []);
  const tiers = useMemo(() => qualityTiers(maxDpr), [maxDpr]);
  const [tier, setTier] = useState(tiers.length - 1);
  const reduced = useReducedMotion();

  // PerformanceMonitor proposes steps; this governor applies them with hysteresis.
  const gov = useRef({ tier: tiers.length - 1, changedAt: 0, droppedAt: -Infinity, climbedAt: -Infinity, locked: false });
  const onDecline = useCallback(() => {
    const g = gov.current;
    const now = performance.now();
    if (g.tier <= 0 || now - g.changedAt < SETTLE) return;
    if (now - g.climbedAt < FLIP_WINDOW) g.locked = true;
    g.changedAt = g.droppedAt = now;
    setTier(--g.tier);
  }, []);
  const onIncline = useCallback(() => {
    const g = gov.current;
    const now = performance.now();
    if (g.locked || g.tier >= tiers.length - 1) return;
    if (now - g.changedAt < CLIMB_SETTLE || now - g.droppedAt < CLIMB_AFTER_DROP) return;
    g.changedAt = g.climbedAt = now;
    setTier(++g.tier);
  }, [tiers.length]);

  const q = tiers[tier] ?? tiers[0]!;
  useEffect(() => {
    if (import.meta.env.DEV) (window as unknown as { __tier?: string }).__tier = `${tier}/${tiers.length - 1} dpr ${q.dpr}${q.full ? ' full post' : ' tone map only'}`;
  }, [tier, tiers.length, q.dpr, q.full]);
  return (
    <Canvas frameloop="never" dpr={q.dpr} gl={GL} camera={{ fov: 30, near: 0.1, far: 900, position: [5, 1.4, 6] }} style={CANVAS_STYLE}>
      {/* on-demand frames (reduced motion) would read as a slow GPU: only measure a continuous loop */}
      {reduced ? null : <PerformanceMonitor ms={250} iterations={10} threshold={0.75} onDecline={onDecline} onIncline={onIncline} />}
      <Stage onReady={onReady} />
      <Effects full={q.full} />
    </Canvas>
  );
}

/**
 * The scene's parts mount one per idle task (audit M6): the WebGL context, the environment bake, the sky
 * bake, the road props and each car rig would otherwise all build inside ONE commit — a 0.9–1.5 s task on a
 * slow phone that blocks scrolling. Nothing renders until every part is in and warmed (the poster covers it).
 */
const PARTS = 6;

function Stage({ onReady }: { onReady: () => void }) {
  const phys = useRef<CarRig | null>(null);
  const twin = useRef<CarRig | null>(null);
  const model = useRef<CarRig | null>(null);
  const rigs = useMemo<Rigs>(() => ({ phys, twin, model }), []);
  // the open-loop model is drawn with dotted outlines (the legend's swatch). Swapped in as the rig is
  // created — before the loop compiles every program — so its first appearance never compiles a shader.
  const undot = useRef<(() => void) | null>(null);
  const modelRef = useCallback((rig: CarRig | null) => {
    model.current = rig;
    undot.current?.();
    undot.current = rig ? dottedGhost(rig, TOKENS.model) : null;
  }, []);
  const floor = useRef<FloorHandle | null>(null);
  const bump = useRef<THREE.Group | null>(null);
  const [parts, setParts] = useState(0);
  useEffect(() => {
    if (parts >= PARTS) return;
    let alive = true;
    void nextIdle(120).then(() => {
      if (alive) setParts((n) => n + 1);
    });
    return () => {
      alive = false;
    };
  }, [parts]);

  return (
    <>
      <Loop ready={parts >= PARTS} />
      {parts >= 1 ? <Studio /> : null}
      {parts >= 2 ? (
        <>
          <Sky />
          <Stars />
          <Floor handle={floor} />
          <SpeedBump bumpRef={bump} />
        </>
      ) : null}
      {parts >= 3 ? <CyberCar ref={phys} /> : null}
      {parts >= 4 ? <CyberCar ref={twin} variant="ghost" /> : null}
      {parts >= 5 ? <CyberCar ref={modelRef} variant="ghost" /> : null}
      <Director rigs={rigs} floor={floor} bump={bump} onFirstFrame={onReady} />
    </>
  );
}

const isDrawable = (o: THREE.Object3D) => (o as THREE.Mesh).isMesh === true || (o as THREE.Line).isLine === true || (o as THREE.Points).isPoints === true;

/**
 * Compile every program and draw each object once, offscreen, while the poster still covers the canvas —
 * hidden ones too (the ghosts, the breaker), so nothing compiles the first time it appears. In slices: a
 * few objects' programs per idle task (KHR_parallel_shader_compile links them off the main thread where it
 * exists), then one first draw per object per task (the first draw of a program queries all its uniforms,
 * synchronously). Renders into a small half-float target, the path the composer renders the scene through.
 */
async function warmUp(gl: THREE.WebGLRenderer, scene: THREE.Scene, camera: THREE.Camera, alive: () => boolean): Promise<void> {
  const items: THREE.Object3D[] = [];
  scene.traverse((o) => {
    if (isDrawable(o)) items.push(o);
  });
  await sliced(
    items.map((o) => () => void gl.compile(o, camera, scene)),
    alive,
  );
  if (!alive()) return;
  await gl.compileAsync(scene, camera).catch(() => undefined); // waits for parallel links; instant without the extension
  const target = new THREE.WebGLRenderTarget(16, 16, { type: THREE.HalfFloatType, depthBuffer: true });
  try {
    await sliced(
      items.map((o) => () => drawOnce(gl, scene, camera, items, o, target)),
      alive,
    );
  } finally {
    target.dispose();
  }
}

/** Render `scene` with only `item` (and its ancestors) visible. */
function drawOnce(gl: THREE.WebGLRenderer, scene: THREE.Scene, camera: THREE.Camera, items: readonly THREE.Object3D[], item: THREE.Object3D, target: THREE.WebGLRenderTarget) {
  const flipped: THREE.Object3D[] = [];
  for (const o of items)
    if (o !== item && o.visible) {
      o.visible = false;
      flipped.push(o);
    }
  for (let p: THREE.Object3D | null = item; p; p = p.parent)
    if (!p.visible) {
      p.visible = true;
      flipped.push(p);
    }
  const prev = gl.getRenderTarget();
  try {
    gl.setRenderTarget(target);
    gl.render(scene, camera);
  } finally {
    gl.setRenderTarget(prev);
    for (const o of flipped) o.visible = !o.visible;
  }
}

/**
 * Owns the render loop: warm up first (in slices, once every part has mounted), then one frame per vsync
 * from requestAnimationFrame, advanced with the rAF timestamp (so dt is exact, independent of other work in
 * the frame). Parked while the tab is hidden or no stage section is on screen; on demand only with reduced
 * motion.
 */
function Loop({ ready }: { ready: boolean }) {
  const gl = useThree((s) => s.gl);
  const scene = useThree((s) => s.scene);
  const camera = useThree((s) => s.camera);
  const get = useThree((s) => s.get);
  const width = useThree((s) => s.size.width);
  const height = useThree((s) => s.size.height);
  const dpr = useThree((s) => s.viewport.dpr);
  const compiled = useRef(false);

  useEffect(() => {
    let alive = true;
    let raf = 0;
    let pending = 0;
    const awake = () => alive && compiled.current && story.stageVisible && !document.hidden;
    const frame = (ts: number) => {
      raf = 0;
      if (!awake()) return;
      if (!story.reducedMotion || pending > 0) {
        if (pending > 0) pending--;
        advance(ts / 1000, true, get());
      }
      // the frame may already have asked for the next one (story.invalidate → kick): never chain twice
      if (!raf && (!story.reducedMotion || pending > 0)) raf = requestAnimationFrame(frame);
    };
    const kick = () => {
      if (!raf && awake()) raf = requestAnimationFrame(frame);
    };
    const park = () => {
      if (raf) cancelAnimationFrame(raf);
      raf = 0;
    };
    const invalidate = () => {
      pending = Math.max(pending, 2);
      kick();
    };
    const wake = () => {
      if (!awake()) return park();
      pending = Math.max(pending, 2);
      kick();
    };
    story.invalidate = invalidate;
    story.wake = wake;
    document.addEventListener('visibilitychange', wake);
    return () => {
      alive = false;
      park();
      document.removeEventListener('visibilitychange', wake);
      if (story.invalidate === invalidate) story.invalidate = () => {};
      if (story.wake === wake) story.wake = () => {};
    };
  }, [get]);

  useEffect(() => {
    if (!ready || compiled.current) return;
    let alive = true;
    const start = () => {
      if (!alive || compiled.current) return;
      compiled.current = true;
      story.wake();
    };
    // a watchdog starts rendering anyway if a driver never reports its programs ready
    const watchdog = window.setTimeout(start, 12000);
    void warmUp(gl, scene, camera, () => alive)
      .then(drained) // and whatever else queued its warm-up (post-processing)
      .then(() => {
        clearTimeout(watchdog);
        start();
      });
    return () => {
      alive = false;
      clearTimeout(watchdog);
    };
  }, [ready, gl, scene, camera]);

  // a resize clears the drawing buffer: make sure a frame follows (matters while rendering on demand)
  useEffect(() => story.invalidate(), [width, height, dpr]);
  return null;
}
