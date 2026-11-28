import { useEffect, useImperativeHandle, useLayoutEffect, useMemo, useState, type Ref } from 'react';
import type { ThreeElements } from '@react-three/fiber';
import { buildCarRig } from './buildCarRig';
import { loadConcept } from './conceptLoader';
import type { CarModelId, CarRig, CarVariant } from './types';

export type VehicleModelStatus = 'ready' | 'loading' | 'error';

export type VehicleModelProps = Omit<ThreeElements['group'], 'ref'> & {
  /** The rig currently on screen (q1 until the concept model is ready). */
  ref?: Ref<CarRig>;
  model?: CarModelId;
  variant?: CarVariant;
  /** 0 = opaque paint, 1 = x-ray. Leave undefined when the caller drives setXray itself. */
  xray?: number;
  /** Called in the commit (before the next frame) with the rig on screen: on mount and on every swap. */
  onRig?: (rig: CarRig) => void;
  onStatus?: (status: VehicleModelStatus) => void;
};

/**
 * A vehicle that upgrades progressively: the procedural q1 rig renders at once; with model="concept" the
 * GLB loads in the background and replaces it in a single commit (the caller re-poses the new rig before
 * the next frame, so there is no pose jump). Both rigs stay built while mounted, so switching back and
 * forth is free; everything is disposed on unmount.
 * The concept GHOST is re-meshed to a light proxy (≈ 88k → < 25k triangles, see ghostProxy.ts): it is an
 * additive Fresnel silhouette, so the source density buys nothing but fill and vertex cost.
 */
export function VehicleModel({ ref, model = 'q1', variant = 'physical', xray, onRig, onStatus, ...group }: VehicleModelProps) {
  const q1 = useMemo(() => buildCarRig(variant), [variant]);
  useEffect(() => () => q1.dispose(), [q1]);

  const [concept, setConcept] = useState<CarRig | null>(null);
  const [failed, setFailed] = useState(false);
  const wantConcept = model === 'concept';
  const conceptReady = concept !== null && concept.variant === variant;

  useEffect(() => {
    if (!wantConcept || conceptReady) return;
    let alive = true;
    setFailed(false);
    loadConcept()
      .then(async (asset) => {
        // the ghost re-mesher is only needed with the detailed model: an async chunk, like the loader
        const lighten = variant === 'ghost' ? (await import('./ghostProxy')).lightenGhost : null;
        if (!alive) return;
        const rig = asset.build(variant);
        setConcept(lighten ? lighten(rig) : rig);
      })
      .catch(() => {
        if (alive) setFailed(true);
      });
    return () => {
      alive = false;
    };
  }, [wantConcept, conceptReady, variant]);
  useEffect(() => {
    const c = concept;
    return () => c?.dispose();
  }, [concept]);

  const active = wantConcept && conceptReady ? concept : q1;
  useImperativeHandle(ref, () => active, [active]);
  useLayoutEffect(() => {
    onRig?.(active);
  }, [active, onRig]);
  useEffect(() => {
    if (xray !== undefined) active.setXray(xray);
  }, [active, xray]);
  const status: VehicleModelStatus = !wantConcept || conceptReady ? 'ready' : failed ? 'error' : 'loading';
  useEffect(() => {
    onStatus?.(status);
  }, [status, onStatus]);

  return (
    <group {...group}>
      <primitive object={active.root} />
    </group>
  );
}
