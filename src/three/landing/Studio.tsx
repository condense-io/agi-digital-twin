import { useEffect, useLayoutEffect, useState, type ReactNode } from 'react';
import { createPortal, useThree } from '@react-three/fiber';
import { Lightformer } from '@react-three/drei';
import * as THREE from 'three';

/**
 * Automotive "studio stripes" with no HDRI download: emissive Lightformers rendered ONCE into a cube map
 * (the semantics of drei's <Environment frames={1}>), then PMREM-filtered by three for the clearcoat.
 *
 * Why not drei's <Environment> itself: its module statically imports the RGBE / EXR / gain-map loaders
 * (three-stdlib + @monogrid/gainmap-js + fflate ≈ 42 KB min) even when only Lightformers are used.
 */
function BakedEnvironment({
  children,
  resolution = 256,
  intensity = 1,
}: {
  children: ReactNode;
  resolution?: number;
  intensity?: number;
}) {
  const gl = useThree((s) => s.gl);
  const scene = useThree((s) => s.scene);
  const [virtual] = useState(() => new THREE.Scene());
  const [fbo] = useState(() => {
    const t = new THREE.WebGLCubeRenderTarget(resolution);
    t.texture.type = THREE.HalfFloatType;
    return t;
  });
  const [cubeCam] = useState(() => new THREE.CubeCamera(0.1, 100, fbo));

  // Children (portal) commit and run their layout effects first, so the Lightformers are placed by now.
  useLayoutEffect(() => {
    const autoClear = gl.autoClear;
    gl.autoClear = true;
    cubeCam.update(gl, virtual); // frames={1}: a single bake, never re-rendered
    gl.autoClear = autoClear;
    const prev = scene.environment;
    const prevIntensity = scene.environmentIntensity;
    scene.environment = fbo.texture;
    scene.environmentIntensity = intensity;
    return () => {
      scene.environment = prev;
      scene.environmentIntensity = prevIntensity;
    };
  }, [gl, scene, virtual, cubeCam, fbo, intensity]);
  useEffect(() => () => fbo.dispose(), [fbo]);

  return createPortal(<>{children}</>, virtual);
}

export function Studio() {
  return (
    <>
      <BakedEnvironment resolution={256} intensity={0.85}>
        <color attach="background" args={['#020409']} />
        {/* long overhead softbox: the roof / bonnet spine highlight */}
        <Lightformer form="rect" intensity={2.4} color="#d6e4ff" scale={[16, 2.2, 1]} position={[0, 8, 0]} />
        {/* side strips: crisp horizontal lines along the doors */}
        <Lightformer form="rect" intensity={1.6} color="#a8c6ff" scale={[22, 0.32, 1]} position={[9, 1.5, 0]} />
        <Lightformer form="rect" intensity={1.1} color="#a8c6ff" scale={[22, 0.22, 1]} position={[9, 3.4, 0]} />
        <Lightformer form="rect" intensity={1.6} color="#a8c6ff" scale={[22, 0.32, 1]} position={[-9, 1.5, 0]} />
        {/* low bounce strips: a second, lower reflection line along the doors */}
        <Lightformer form="rect" intensity={0.8} color="#7fa6e6" scale={[22, 0.5, 1]} position={[9, -1.2, 0]} />
        <Lightformer form="rect" intensity={0.8} color="#7fa6e6" scale={[22, 0.5, 1]} position={[-9, -1.2, 0]} />
        {/* front and rear low strips */}
        <Lightformer form="rect" intensity={1.3} color="#cfe0ff" scale={[12, 0.5, 1]} position={[0, 1.1, 10]} />
        <Lightformer form="rect" intensity={0.9} color="#cfe0ff" scale={[12, 0.5, 1]} position={[0, 1.1, -10]} />
        {/* cool rim ring behind, faint warm kick front-left */}
        <Lightformer form="ring" intensity={1.4} color="#5aa9ff" scale={5} position={[0, 4, -12]} />
        <Lightformer form="rect" intensity={0.55} color="#ffd8b0" scale={[4, 1.6, 1]} position={[-7, 4, 6]} />
      </BakedEnvironment>
      <hemisphereLight args={['#4d6fa8', '#05080f', 0.35]} />
      <directionalLight position={[5, 8, 6]} intensity={1.1} color="#e6eeff" />
      <directionalLight position={[-4, 3, -8]} intensity={1.6} color="#7fb6ff" />
    </>
  );
}
