import { useEffect, useLayoutEffect, useState, type ReactNode } from 'react';
import { createPortal, useThree } from '@react-three/fiber';
import * as THREE from 'three';

/**
 * Paint reflections without an HDRI: the children (emissive Lightformers) are rendered ONCE into a cube map
 * that becomes scene.environment (three PMREM-filters it for the clear-coat). Same semantics as drei's
 * <Environment frames={1}>, without its module, which statically imports the RGBE / EXR / gain-map loaders
 * (three-stdlib + @monogrid/gainmap-js + fflate ≈ 42 KB min) even when only Lightformers are used
 * (audit M5; the landing's Studio does the same).
 */
export function BakedEnvironment({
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

  // The portal's children commit and run their layout effects first, so the Lightformers are in place.
  useLayoutEffect(() => {
    const autoClear = gl.autoClear;
    gl.autoClear = true;
    cubeCam.update(gl, virtual); // frames = 1: a single bake, never re-rendered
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
