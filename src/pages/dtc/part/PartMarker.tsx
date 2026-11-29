/** Fallback marker at the part's anchor: shows the place until the effects layer draws its own highlight. */
import { useLayoutEffect, useRef, useState } from 'react';
import { useFrame, useThree } from '@react-three/fiber';
import * as THREE from 'three';
import type { CarRig } from '@/three/car';
import { partAnchorLocal } from '@/three/car/partAnchor';
import type { EffectTone, PartId } from '@/story/contracts';
import { TOKENS } from '@/ui/tokens';

const TONE_HEX: Readonly<Record<EffectTone, string>> = { alarm: TOKENS.state.ALARM, warning: TOKENS.state.PENDING, info: TOKENS.accent, ok: TOKENS.state.NORMAL };

export function PartMarker({ part, rig, tone, arEl }: { part: PartId; rig: CarRig; tone: EffectTone; arEl: HTMLElement | null }) {
  const invalidate = useThree((s) => s.invalidate);
  const group = useRef<THREE.Group>(null);
  const core = useRef<THREE.Mesh>(null);
  const halo = useRef<THREE.Mesh>(null);
  const [h, setH] = useState(0.5);
  const color = TONE_HEX[tone];
  useLayoutEffect(() => {
    const g = group.current;
    if (!g) return;
    rig.root.updateMatrixWorld(true);
    partAnchorLocal(part, rig, g.position);
    rig.body.localToWorld(g.position);
    setH(Math.max(0.02, g.position.y));
    invalidate();
  }, [part, rig, invalidate]);
  useFrame(({ camera }) => {
    const c = core.current;
    const o = halo.current;
    if (!c || !o) return;
    o.quaternion.copy(camera.quaternion);
    // the effects layer has drawn its AR card: its own highlight replaces the core and the halo
    const live = !!arEl && arEl.firstElementChild !== null;
    if (c.visible === live) {
      c.visible = !live;
      o.visible = !live;
    }
  });
  return (
    <group ref={group}>
      <mesh ref={core} renderOrder={20}>
        <sphereGeometry args={[0.045, 20, 14]} />
        <meshBasicMaterial color={color} depthTest={false} transparent opacity={0.95} />
      </mesh>
      <mesh ref={halo} renderOrder={21}>
        <ringGeometry args={[0.09, 0.105, 48]} />
        <meshBasicMaterial color={color} depthTest={false} transparent opacity={0.8} side={THREE.DoubleSide} />
      </mesh>
      <mesh position={[0, -h / 2, 0]} renderOrder={19}>
        <cylinderGeometry args={[0.004, 0.004, h, 6]} />
        <meshBasicMaterial color={TOKENS.textMid} depthTest={false} transparent opacity={0.55} />
      </mesh>
      <mesh position={[0, -h + 0.004, 0]} rotation-x={-Math.PI / 2}>
        <ringGeometry args={[0.13, 0.15, 48]} />
        <meshBasicMaterial color={color} transparent opacity={0.6} side={THREE.DoubleSide} />
      </mesh>
    </group>
  );
}
