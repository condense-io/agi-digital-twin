import { useEffect, useImperativeHandle, useMemo, type Ref } from 'react';
import type { ThreeElements } from '@react-three/fiber';
import { buildCarRig, type CarRig, type CarVariant } from './buildCarRig';

export type CyberCarProps = ThreeElements['group'] & {
  ref?: Ref<CarRig>;
  variant?: CarVariant;
  /** 0 = opaque paint, 1 = x-ray shell showing battery, motor, suspension, sensors. */
  xray?: number;
};

/** The brandless Q1 rig. Pose it imperatively with applyPose(rig, pose, t) from a useFrame loop. */
export function CyberCar({ ref, variant = 'physical', xray = 0, ...group }: CyberCarProps) {
  const rig = useMemo(() => buildCarRig(variant), [variant]);
  useImperativeHandle(ref, () => rig, [rig]);
  useEffect(() => () => rig.dispose(), [rig]);
  useEffect(() => rig.setXray(xray), [rig, xray]);
  return (
    <group {...group}>
      <primitive object={rig.root} />
    </group>
  );
}
