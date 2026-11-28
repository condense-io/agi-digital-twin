import { useEffect, useMemo, useRef, type RefObject } from 'react';
import { useThree } from '@react-three/fiber';
import * as THREE from 'three';
import { TOKENS } from '@/ui/tokens';
import { bumpProfile } from './choreo';

/* -------------------------------------------------------------------------------------------------
 * Sky: navy gradient + horizon glow + an fBm nebula that is baked ONCE into a half-float equirect
 * target (so the per-frame cost is a single texture fetch, not five noise octaves per pixel).
 * ------------------------------------------------------------------------------------------------- */

const NOISE = /* glsl */ `
  vec3 hash3(vec3 p) {
    p = vec3(dot(p, vec3(127.1, 311.7, 74.7)), dot(p, vec3(269.5, 183.3, 246.1)), dot(p, vec3(113.5, 271.9, 124.6)));
    return -1.0 + 2.0 * fract(sin(p) * 43758.5453123);
  }
  float gnoise(vec3 p) {
    vec3 i = floor(p), f = fract(p);
    vec3 u = f * f * (3.0 - 2.0 * f);
    return mix(mix(mix(dot(hash3(i), f), dot(hash3(i + vec3(1,0,0)), f - vec3(1,0,0)), u.x),
                   mix(dot(hash3(i + vec3(0,1,0)), f - vec3(0,1,0)), dot(hash3(i + vec3(1,1,0)), f - vec3(1,1,0)), u.x), u.y),
               mix(mix(dot(hash3(i + vec3(0,0,1)), f - vec3(0,0,1)), dot(hash3(i + vec3(1,0,1)), f - vec3(1,0,1)), u.x),
                   mix(dot(hash3(i + vec3(0,1,1)), f - vec3(0,1,1)), dot(hash3(i + vec3(1,1,1)), f - vec3(1,1,1)), u.x), u.y), u.z);
  }
  float fbm(vec3 p) {
    float a = 0.5, s = 0.0;
    for (int k = 0; k < 6; k++) { s += a * gnoise(p); p = p * 2.03 + 17.1; a *= 0.5; }
    return s;
  }
`;

const BAKE_FRAG = /* glsl */ `
  varying vec2 vUv;
  ${NOISE}
  void main() {
    float lon = (vUv.x - 0.5) * 6.2831853;
    float lat = (vUv.y - 0.5) * 3.1415927;
    vec3 d = vec3(cos(lat) * cos(lon), sin(lat), cos(lat) * sin(lon));
    float warp = fbm(d * 1.3 + 3.0);
    float n = fbm(d * 2.1 + warp * 1.4);
    float m = fbm(d * 4.3 - warp);
    float cloud = smoothstep(0.02, 0.55, n);
    float wisps = smoothstep(0.15, 0.6, m) * cloud;
    vec3 indigo = vec3(0.060, 0.050, 0.185);
    vec3 blue = vec3(0.030, 0.090, 0.210);
    vec3 col = indigo * cloud + blue * wisps * 1.2;
    // keep the band behind the hero framing calmer, richer toward the upper sky
    col *= 0.55 + 0.45 * smoothstep(0.0, 0.6, d.y);
    gl_FragColor = vec4(col, 1.0);
  }
`;

function bakeNebula(gl: THREE.WebGLRenderer): THREE.WebGLRenderTarget {
  const rt = new THREE.WebGLRenderTarget(1024, 512, {
    type: THREE.HalfFloatType,
    depthBuffer: false,
    generateMipmaps: false, // no mips → no seam at the atan wrap
    minFilter: THREE.LinearFilter,
    magFilter: THREE.LinearFilter,
  });
  const mat = new THREE.ShaderMaterial({
    vertexShader: `varying vec2 vUv; void main(){ vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }`,
    fragmentShader: BAKE_FRAG,
    depthTest: false,
    depthWrite: false,
  });
  const quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), mat);
  const scene = new THREE.Scene();
  scene.add(quad);
  const cam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  const prev = gl.getRenderTarget();
  gl.setRenderTarget(rt);
  gl.render(scene, cam);
  gl.setRenderTarget(prev);
  quad.geometry.dispose();
  mat.dispose();
  return rt;
}

const SKY = { top: '#010308', horizon: '#06122a', glow: '#1b4a9c' } as const;

const DITHER = /* glsl */ `
  float dither(vec2 p) { return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453) - 0.5; }
`;

const SKY_FRAG = /* glsl */ `
  uniform sampler2D uNebula;
  uniform vec3 uTop;
  uniform vec3 uHorizon;
  uniform vec3 uGlow;
  varying vec3 vDir;
  ${DITHER}
  void main() {
    vec3 d = normalize(vDir);
    float h = d.y;
    vec3 col = mix(uHorizon, uTop, smoothstep(-0.02, 0.5, h));
    col += uGlow * (exp(-abs(h) * 42.0) * 0.7 + exp(-abs(h) * 9.0) * 0.18);
    vec2 uv = vec2(atan(d.z, d.x) / 6.2831853 + 0.5, asin(clamp(h, -1.0, 1.0)) / 3.1415927 + 0.5);
    col += texture2D(uNebula, uv).rgb * smoothstep(-0.02, 0.2, h);
    col += dither(gl_FragCoord.xy) * 0.0016;
    gl_FragColor = vec4(max(col, 0.0), 1.0);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }
`;

export function Sky() {
  const gl = useThree((s) => s.gl);
  const nebula = useMemo(() => bakeNebula(gl), [gl]);
  useEffect(() => () => nebula.dispose(), [nebula]);
  const mat = useMemo(
    () =>
      new THREE.ShaderMaterial({
        uniforms: {
          uNebula: { value: nebula.texture },
          uTop: { value: new THREE.Color(SKY.top) },
          uHorizon: { value: new THREE.Color(SKY.horizon) },
          uGlow: { value: new THREE.Color(SKY.glow) },
        },
        vertexShader: `varying vec3 vDir; void main(){ vDir = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
        fragmentShader: SKY_FRAG,
        side: THREE.BackSide,
        depthWrite: false,
      }),
    [nebula],
  );
  const geo = useMemo(() => new THREE.SphereGeometry(420, 48, 24), []);
  useEffect(
    () => () => {
      mat.dispose();
      geo.dispose();
    },
    [mat, geo],
  );
  return <mesh geometry={geo} material={mat} renderOrder={-3} frustumCulled={false} />;
}

/* ------------------------------- Stars: one static draw call -------------------------------- */

function mulberry32(seed: number) {
  return () => {
    let t = (seed += 0x6d2b79f5);
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function Stars({ count = 2600 }: { count?: number }) {
  const dpr = useThree((s) => s.viewport.dpr);
  const { geo, mat } = useMemo(() => {
    const rnd = mulberry32(7);
    const pos = new Float32Array(count * 3);
    const size = new Float32Array(count);
    const bright = new Float32Array(count);
    for (let i = 0; i < count; i++) {
      const y = 0.02 + Math.pow(rnd(), 0.8) * 0.98; // upper hemisphere only
      const a = rnd() * Math.PI * 2;
      const r = Math.sqrt(1 - y * y);
      pos.set([Math.cos(a) * r * 380, y * 380, Math.sin(a) * r * 380], i * 3);
      const k = Math.pow(rnd(), 6);
      size[i] = 1.1 + k * 2.4;
      bright[i] = 0.18 + k * 0.72;
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    geo.setAttribute('aSize', new THREE.BufferAttribute(size, 1));
    geo.setAttribute('aBright', new THREE.BufferAttribute(bright, 1));
    const mat = new THREE.ShaderMaterial({
      uniforms: { uDpr: { value: 1 } },
      vertexShader: /* glsl */ `
        attribute float aSize; attribute float aBright; uniform float uDpr; varying float vB;
        void main() {
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
          gl_PointSize = aSize * uDpr; vB = aBright;
        }`,
      fragmentShader: /* glsl */ `
        varying float vB;
        void main() {
          float d = length(gl_PointCoord - 0.5);
          float a = smoothstep(0.5, 0.05, d);
          gl_FragColor = vec4(vec3(0.78, 0.86, 1.0) * vB * a, 1.0);
          #include <colorspace_fragment>
        }`,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      transparent: true,
    });
    return { geo, mat };
  }, [count]);
  mat.uniforms.uDpr!.value = dpr;
  useEffect(
    () => () => {
      geo.dispose();
      mat.dispose();
    },
    [geo, mat],
  );
  return <points geometry={geo} material={mat} renderOrder={-2} frustumCulled={false} />;
}

/* ------------------------------ Floor: anti-aliased cyber grid ------------------------------ */

export interface FloorHandle {
  uniforms: {
    uOffset: { value: number };
    uShadow: { value: THREE.Vector4 };
  };
}

const FLOOR_FRAG = /* glsl */ `
  uniform float uOffset;
  uniform vec4 uShadow; // xz centre, xz half-size
  uniform vec3 uLine;
  uniform vec3 uBase;
  uniform vec3 uHorizon;
  uniform vec3 uGlow;
  varying vec3 vWorld;
  ${DITHER}
  float grid(vec2 p, float w) {
    vec2 fw = fwidth(p);
    vec2 g = abs(fract(p - 0.5) - 0.5) / (fw * w);
    float l = 1.0 - min(min(g.x, g.y), 1.0);
    // fade cells that shrink below ~2 px: no moiré toward the horizon
    return l * (1.0 - smoothstep(0.18, 0.5, max(fw.x, fw.y)));
  }
  void main() {
    vec2 p = vWorld.xz + vec2(0.0, uOffset);
    float r = length(vWorld.xz);
    float near = exp(-r * 0.045);
    float l1 = grid(p, 1.0);
    float l5 = grid(p / 5.0, 1.4);
    vec3 col = uBase * (0.55 + 0.45 * near);
    col += uLine * (l1 * 0.05 + l5 * 0.13) * (0.25 + 0.75 * near);
    // soft under-car glow and a contact shadow
    vec2 q = (vWorld.xz - uShadow.xy) / uShadow.zw;
    float e = dot(q, q);
    col += uGlow * exp(-e * 0.55) * 0.05;
    col *= 1.0 - 0.72 * exp(-e * 2.4);
    // haze into the sky's horizon colour
    float dist = length(vWorld - cameraPosition);
    col = mix(col, uHorizon, 1.0 - exp(-dist * 0.016));
    col += dither(gl_FragCoord.xy) * 0.0016;
    gl_FragColor = vec4(max(col, 0.0), 1.0);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }
`;

export function Floor({ handle }: { handle: RefObject<FloorHandle | null> }) {
  const mat = useMemo(
    () =>
      new THREE.ShaderMaterial({
        uniforms: {
          uOffset: { value: 0 },
          uShadow: { value: new THREE.Vector4(0, 0, 1.15, 2.35) },
          uLine: { value: new THREE.Color(TOKENS.accent) },
          uBase: { value: new THREE.Color('#050b17') },
          // the sky's colour right at the horizon (base + glow peak), so the grid hazes into it seamlessly
          uHorizon: { value: new THREE.Color(SKY.horizon).add(new THREE.Color(SKY.glow).multiplyScalar(0.82)) },
          uGlow: { value: new THREE.Color(TOKENS.accent) },
        },
        vertexShader: `varying vec3 vWorld; void main(){ vec4 w = modelMatrix * vec4(position, 1.0); vWorld = w.xyz; gl_Position = projectionMatrix * viewMatrix * w; }`,
        fragmentShader: FLOOR_FRAG,
      }),
    [],
  );
  const geo = useMemo(() => new THREE.PlaneGeometry(900, 900).rotateX(-Math.PI / 2), []);
  useEffect(() => {
    handle.current = mat as unknown as FloorHandle;
    return () => {
      handle.current = null;
      mat.dispose();
      geo.dispose();
    };
  }, [handle, mat, geo]);
  return <mesh geometry={geo} material={mat} renderOrder={-1} />;
}

/* ------------------------------------ Speed breaker --------------------------------------- */

/** The modelled breaker: the sim's typical speed breaker (half-sine, 17 cm × 1.5 m) across a 4.4 m lane. */
export const BUMP = { height: 0.17, length: 1.5, width: 4.4 } as const;

/** The modelled breaker's profile (the sim's half-sine at BUMP's size). */
function bumpHeight(x: number): number {
  return bumpProfile(x, BUMP.length, BUMP.height);
}

/** Resize the breaker to a sim feature (geometry is built at BUMP's size). */
export function sizeBump(group: THREE.Group, length: number, height: number): void {
  group.scale.set(1, height / BUMP.height, length / BUMP.length);
}

export function SpeedBump({ bumpRef }: { bumpRef: RefObject<THREE.Group | null> }) {
  const local = useRef<THREE.Group>(null);
  const { geo, edges, mat, line } = useMemo(() => {
    const s = new THREE.Shape();
    const h = BUMP.length / 2;
    s.moveTo(-h, 0);
    for (let i = 1; i < 32; i++) {
      const x = -h + (i / 32) * BUMP.length;
      s.lineTo(x, bumpHeight(x));
    }
    s.lineTo(h, 0);
    s.lineTo(-h, 0);
    const geo = new THREE.ExtrudeGeometry(s, { depth: BUMP.width, bevelEnabled: false, curveSegments: 1 });
    geo.rotateY(-Math.PI / 2);
    geo.translate(BUMP.width / 2, 0, 0);
    geo.computeVertexNormals();
    const edges = new THREE.EdgesGeometry(geo, 35);
    const mat = new THREE.MeshStandardMaterial({ color: '#0d1a33', roughness: 0.55, metalness: 0.25 });
    // chevrons pointing along travel, painted in a desaturated white (restraint: no hazard yellow)
    const head = /* glsl */ `#include <common>
varying vec3 vBumpP;`;
    mat.onBeforeCompile = (sh) => {
      sh.vertexShader = sh.vertexShader
        .replace('#include <common>', head)
        .replace('#include <begin_vertex>', `#include <begin_vertex>\nvBumpP = position;`);
      sh.fragmentShader = sh.fragmentShader.replace('#include <common>', head).replace(
        '#include <emissivemap_fragment>',
        /* glsl */ `#include <emissivemap_fragment>
float chev = step(0.62, fract((abs(vBumpP.x) * 0.55 + vBumpP.z) * 1.6));
float top = smoothstep(0.01, 0.03, vBumpP.y);
diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.42, 0.47, 0.55), chev * top);`,
      );
    };
    mat.customProgramCacheKey = () => 'q1-bump-chevrons';
    const line = new THREE.LineBasicMaterial({ color: TOKENS.accent, transparent: true, opacity: 0.7, toneMapped: false });
    return { geo, edges, mat, line };
  }, []);
  useEffect(() => {
    bumpRef.current = local.current;
    return () => {
      bumpRef.current = null;
      geo.dispose();
      edges.dispose();
      mat.dispose();
      line.dispose();
    };
  }, [bumpRef, geo, edges, mat, line]);
  return (
    <group ref={local} visible={false}>
      <mesh geometry={geo} material={mat} />
      <lineSegments geometry={edges} material={line} />
    </group>
  );
}
