import { memo } from 'react';
import { Lightformer } from '@react-three/drei';
import { BakedEnvironment } from './BakedEnvironment';

/**
 * Paint reflections without an HDRI download: a Lightformer studio rendered once into the environment map.
 * Two long cool softboxes, a warm key strip and a cyan rim ring put "studio stripes" on the clear-coat.
 * Memoised so React re-renders never re-bake it.
 */
export const Studio = memo(function Studio() {
  return (
    <>
      <BakedEnvironment resolution={256} intensity={0.95}>
        <color attach="background" args={['#03060d']} />
        <Lightformer form="rect" intensity={2.6} color="#a9c8ff" position={[0, 7, -2.5]} rotation-x={Math.PI / 2} scale={[16, 1.3, 1]} />
        <Lightformer form="rect" intensity={1.8} color="#a9c8ff" position={[0, 7, 3]} rotation-x={Math.PI / 2} scale={[16, 0.9, 1]} />
        <Lightformer form="rect" intensity={1.5} color="#ffd9b3" position={[-8, 2.4, 0]} rotation-y={Math.PI / 2} scale={[12, 0.55, 1]} />
        <Lightformer form="rect" intensity={0.9} color="#5aa9ff" position={[8, 1.6, 0]} rotation-y={-Math.PI / 2} scale={[12, 0.4, 1]} />
        <Lightformer form="ring" intensity={1.3} color="#3fd8e0" position={[5, 3, -8]} scale={5} target={[0, 0, 0]} />
        <Lightformer form="rect" intensity={0.35} color="#16315c" position={[0, -2, 0]} rotation-x={-Math.PI / 2} scale={[30, 30, 1]} />
      </BakedEnvironment>
      <hemisphereLight args={['#6d8fc4', '#04070f', 0.45]} />
      <directionalLight position={[-6, 9, 5]} intensity={1.15} color="#dfe9ff" />
      <directionalLight position={[7, 3, -6]} intensity={0.45} color="#3fd8e0" />
    </>
  );
});
