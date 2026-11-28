import { useEffect, useRef, useState } from 'react';
import { useFrame, useThree } from '@react-three/fiber';
import { BloomEffect, EffectComposer, EffectPass, RenderPass, SMAAEffect, SMAAPreset, ToneMappingEffect, ToneMappingMode } from 'postprocessing';
import { HalfFloatType, NoToneMapping } from 'three';

export type PostTier = 'high' | 'medium' | 'low';

/**
 * Mipmap-bloom intensity per quality tier. The MIP chain keeps ONE size for every tier: changing its levels
 * re-allocates render targets, which showed as a black frame whenever the quality tier stepped mid-drive.
 */
const BLOOM_LEVELS = 6;
const BLOOM: Record<Exclude<PostTier, 'low'>, { intensity: number }> = {
  high: { intensity: 0.8 },
  medium: { intensity: 0.65 },
};

/**
 * The twin's post stack, driven directly (not through @react-three/postprocessing, whose barrel pulls in
 * n8ao ≈ 43 KB and maath; audit M5). Same structure as the landing's Effects, plus per-tier bloom levels:
 *  RenderPass → ONE merged EffectPass (SMAA, mipmap bloom with threshold 1 so only HDR emissives glow,
 *  Khronos PBR Neutral tone mapping). SMAA comes first: it resamples its input, so effects ahead of it in
 *  a merged pass would be lost.
 *  - Tier "low" swaps in a tone-mapping-only pass. The scene always renders into the composer's target and
 *    the renderer itself never tone maps, so a tier change never recompiles the scene's materials.
 *  - Both passes are built and their shaders warmed once at mount.
 * Scene materials therefore always compile for a render target (linear output, no renderer tone mapping):
 * the runtime's warm-up renders must use a render target too.
 */
export function PostFX({ tier }: { tier: PostTier }) {
  const gl = useThree((s) => s.gl);
  const scene = useThree((s) => s.scene);
  const camera = useThree((s) => s.camera);
  const size = useThree((s) => s.size);
  const dpr = useThree((s) => s.viewport.dpr);
  const [rig, setRig] = useState<{ composer: EffectComposer; full: EffectPass; lite: EffectPass; bloom: BloomEffect } | null>(null);

  // GPU resources live in an effect (not useMemo) so StrictMode / discarded renders never leak.
  useEffect(() => {
    const composer = new EffectComposer(gl, { frameBufferType: HalfFloatType, multisampling: 0, stencilBuffer: false });
    const scenePass = new RenderPass(scene, camera);
    composer.addPass(scenePass);
    const bloom = new BloomEffect({ mipmapBlur: true, luminanceThreshold: 1, luminanceSmoothing: 0.15, intensity: BLOOM.high.intensity, radius: 0.72, levels: BLOOM_LEVELS });
    const fullPass = new EffectPass(camera, new SMAAEffect({ preset: SMAAPreset.MEDIUM }), bloom, new ToneMappingEffect({ mode: ToneMappingMode.NEUTRAL }));
    const litePass = new EffectPass(camera, new ToneMappingEffect({ mode: ToneMappingMode.NEUTRAL }));
    composer.addPass(fullPass);
    composer.addPass(litePass);
    const prevToneMapping = gl.toneMapping;
    gl.toneMapping = NoToneMapping; // tone mapping happens exactly once, inside the effect pass
    scenePass.enabled = false; // warm both post shaders; the scene's own programs are warmed by the runtime
    for (const on of [litePass, fullPass]) {
      fullPass.enabled = fullPass.renderToScreen = on === fullPass;
      litePass.enabled = litePass.renderToScreen = on === litePass;
      composer.render(0);
    }
    scenePass.enabled = true;
    setRig({ composer, full: fullPass, lite: litePass, bloom });
    return () => {
      gl.toneMapping = prevToneMapping;
      setRig(null);
      composer.dispose();
    };
  }, [gl, scene, camera]);

  useEffect(() => {
    if (!rig) return;
    const full = tier !== 'low';
    rig.full.enabled = rig.full.renderToScreen = full;
    rig.lite.enabled = rig.lite.renderToScreen = !full;
    if (full) rig.bloom.intensity = BLOOM[tier].intensity; // a uniform: no render target changes
  }, [rig, tier]);

  // the composer follows the canvas size in the SAME frame that renders (not in a later effect): a frame drawn
  // with stale render targets after a resize was a visible flash
  const applied = useRef({ w: 0, h: 0, dpr: 0, rig: null as unknown });
  // priority 1: this callback renders the frame (R3F's own render is skipped while it is mounted)
  useFrame((_, delta) => {
    if (!rig) return;
    const a = applied.current;
    if (a.rig !== rig || a.w !== size.width || a.h !== size.height || a.dpr !== dpr) {
      rig.composer.setSize(size.width, size.height);
      a.rig = rig;
      a.w = size.width;
      a.h = size.height;
      a.dpr = dpr;
    }
    rig.composer.render(delta);
  }, 1);

  return null;
}
