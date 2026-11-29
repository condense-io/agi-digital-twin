/** The lazy 3D canvas of the part view. Only src/pages/dtc/part/** imports three.js and the car. */
import { Canvas } from '@react-three/fiber';
import * as THREE from 'three';
import { CAMERA_LIMITS } from '../partView';
import { PartScene, type PartSceneProps } from './PartScene';

const GL = { antialias: true, alpha: false, stencil: false, powerPreference: 'high-performance' as const };
const CAMERA = { fov: CAMERA_LIMITS.fov, near: 0.05, far: 60, position: [5.2, 2.4, 6.2] as [number, number, number] };

export default function PartCanvas(props: PartSceneProps) {
  return (
    <Canvas
      className="!absolute inset-0"
      dpr={[1, 1.5]}
      gl={GL}
      frameloop="demand"
      camera={CAMERA}
      onCreated={({ gl }) => {
        gl.toneMapping = THREE.NeutralToneMapping;
        gl.outputColorSpace = THREE.SRGBColorSpace;
      }}
    >
      <PartScene {...props} />
    </Canvas>
  );
}
