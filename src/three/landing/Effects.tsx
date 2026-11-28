import { useEffect, useState } from 'react';
import { useFrame, useThree } from '@react-three/fiber';
import {
  BloomEffect,
  EffectComposer,
  EffectPass,
  RenderPass,
  SMAAEffect,
  SMAAPreset,
  ToneMappingEffect,
  ToneMappingMode,
} from 'postprocessing';
import { HalfFloatType, NoToneMapping } from 'three';
import { sliced } from './idle';

/**
 * One composer: RenderPass → ONE merged EffectPass (SMAA, mipmap bloom, Khronos PBR Neutral).
 *  - SMAA first: it resamples the input buffer, so effects before it in a merged pass would be lost.
 *  - Bloom only catches HDR emissives (lamps, the selected sensor, alarms): threshold at luminance 1.
 *  - Half-float target, no MSAA (SMAA is far cheaper at high DPR).
 *  - `full={false}` (lowest quality tier) swaps in a tone-mapping-only pass. Both passes are built and
 *    their shaders warmed once at mount, and the renderer itself never tone maps, so a tier change is a
 *    toggle: no rebuild, no shader compile, no recompiled scene programs mid-scroll.
 * Driven directly rather than through @react-three/postprocessing, whose barrel module pulls in n8ao
 * (~43 KB min, not side-effect-free, so it survives tree-shaking).
 */
export function Effects({ full = true }: { full?: boolean }) {
  const gl = useThree((s) => s.gl);
  const scene = useThree((s) => s.scene);
  const camera = useThree((s) => s.camera);
  const size = useThree((s) => s.size);
  const dpr = useThree((s) => s.viewport.dpr);
  const [rig, setRig] = useState<{ composer: EffectComposer; full: EffectPass; lite: EffectPass } | null>(null);

  // GPU resources are created in an effect (not useMemo) so StrictMode / discarded renders never leak.
  useEffect(() => {
    const composer = new EffectComposer(gl, { frameBufferType: HalfFloatType, multisampling: 0, stencilBuffer: false });
    const scenePass = new RenderPass(scene, camera);
    composer.addPass(scenePass);
    const fullPass = new EffectPass(
      camera,
      new SMAAEffect({ preset: SMAAPreset.HIGH }),
      new BloomEffect({ mipmapBlur: true, luminanceThreshold: 1, luminanceSmoothing: 0.12, intensity: 0.85, radius: 0.7 }),
      new ToneMappingEffect({ mode: ToneMappingMode.NEUTRAL }),
    );
    const litePass = new EffectPass(camera, new ToneMappingEffect({ mode: ToneMappingMode.NEUTRAL }));
    composer.addPass(fullPass);
    composer.addPass(litePass);
    // tone mapping happens exactly once, inside the effect pass
    const prevToneMapping = gl.toneMapping;
    gl.toneMapping = NoToneMapping;
    // warm both post shaders before the first frame — one per idle task, on the stage's setup queue (their
    // first use queries every uniform synchronously); the scene's programs warm in the loop's own slices
    let alive = true;
    const warm = (on: EffectPass) => () => {
      scenePass.enabled = false;
      fullPass.enabled = fullPass.renderToScreen = on === fullPass;
      litePass.enabled = litePass.renderToScreen = on === litePass;
      composer.render(0);
      scenePass.enabled = true;
    };
    void sliced([warm(litePass), warm(fullPass)], () => alive).then(() => {
      if (alive) setRig({ composer, full: fullPass, lite: litePass });
    });
    return () => {
      alive = false;
      gl.toneMapping = prevToneMapping;
      setRig(null);
      composer.dispose();
    };
  }, [gl, scene, camera]);

  useEffect(() => {
    if (!rig) return;
    rig.full.enabled = rig.full.renderToScreen = full;
    rig.lite.enabled = rig.lite.renderToScreen = !full;
  }, [rig, full]);

  useEffect(() => {
    rig?.composer.setSize(size.width, size.height);
  }, [rig, size.width, size.height, dpr]);

  // priority 1: this callback renders the frame (R3F's own render is skipped while it is mounted)
  useFrame((_, delta) => {
    rig?.composer.render(delta);
  }, 1);

  return null;
}
