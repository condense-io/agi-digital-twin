import * as THREE from 'three';
import { FRAG_TAIL, NOISE } from './glsl';

/** Horizon colour shared by the sky bake and the grid floor's far haze, so the seam disappears. */
export const HORIZON = new THREE.Color(0.012, 0.026, 0.064);

const BAKE_VERT = /* glsl */ `
  varying vec2 vUv;
  void main() { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }
`;

// Equirect bake: uv → direction with three's equirect convention (atan(z, x), asin(y)).
const BAKE_FRAG = /* glsl */ `
  varying vec2 vUv;
  uniform vec3 uHorizon;
  ${NOISE}
  void main() {
    float phi = (vUv.x - 0.5) * 6.2831853;
    float th = (vUv.y - 0.5) * 3.14159265;
    vec3 dir = vec3(cos(phi) * cos(th), sin(th), sin(phi) * cos(th));
    float e = dir.y;
    vec3 zenith = vec3(0.0035, 0.006, 0.016);
    vec3 col = mix(uHorizon, zenith, smoothstep(0.0, 0.55, e));
    // nebula: domain-warped fBm in deep indigo and teal-blue, kept under ~8 % luminance
    vec3 q = dir * 2.1;
    float warp = fbm(q * 1.6 + 7.0);
    float w = fbm(q + warp * 1.35);
    float neb = smoothstep(0.48, 0.86, w);
    float tint = fbm(q * 0.7 + 3.0);
    vec3 nebCol = mix(vec3(0.028, 0.016, 0.075), vec3(0.008, 0.05, 0.085), smoothstep(0.35, 0.65, tint));
    float band = exp(-pow((dir.z * 0.85 + dir.y * 0.6 - 0.15) * 2.4, 2.0));
    col += nebCol * neb * (0.55 + 0.9 * band) * smoothstep(-0.02, 0.18, e);
    // fine dust lanes darken the nebula a little
    col *= 1.0 - 0.35 * smoothstep(0.55, 0.8, fbm(q * 3.1 + 11.0)) * neb;
    // horizon glow
    col += vec3(0.010, 0.026, 0.06) * exp(-abs(e) * 16.0);
    if (e < 0.0) col = mix(col, uHorizon, smoothstep(0.0, -0.06, e));
    gl_FragColor = vec4(col, 1.0);
  }
`;

const STAR_VERT = /* glsl */ `
  attribute float aSize;
  attribute float aBright;
  varying float vBright;
  uniform float uPixelRatio;
  void main() {
    vBright = aBright;
    vec4 mv = modelViewMatrix * vec4(position, 1.0);
    gl_Position = projectionMatrix * mv;
    gl_PointSize = aSize * uPixelRatio;
  }
`;
const STAR_FRAG = /* glsl */ `
  varying float vBright;
  void main() {
    vec2 c = gl_PointCoord * 2.0 - 1.0;
    float d = dot(c, c);
    float a = smoothstep(1.0, 0.0, d);
    gl_FragColor = vec4(vec3(0.75, 0.85, 1.0) * vBright, a);
    ${FRAG_TAIL}
  }
`;

/** Nebula baked once into a half-float equirect target (used as scene.background) plus a static starfield. */
export class Sky {
  readonly stars: THREE.Points;
  private rt: THREE.WebGLRenderTarget;
  private starMat: THREE.ShaderMaterial;

  constructor(renderer: THREE.WebGLRenderer, scene: THREE.Scene) {
    this.rt = new THREE.WebGLRenderTarget(2048, 1024, {
      type: THREE.HalfFloatType,
      depthBuffer: false,
      generateMipmaps: false,
      minFilter: THREE.LinearFilter,
      magFilter: THREE.LinearFilter,
      colorSpace: THREE.LinearSRGBColorSpace,
    });
    const mat = new THREE.ShaderMaterial({
      vertexShader: BAKE_VERT,
      fragmentShader: BAKE_FRAG,
      uniforms: { uHorizon: { value: HORIZON } },
      depthTest: false,
      depthWrite: false,
    });
    const quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), mat);
    const bakeScene = new THREE.Scene();
    bakeScene.add(quad);
    const cam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
    const prev = renderer.getRenderTarget();
    renderer.setRenderTarget(this.rt);
    renderer.render(bakeScene, cam);
    renderer.setRenderTarget(prev);
    quad.geometry.dispose();
    mat.dispose();
    this.rt.texture.mapping = THREE.EquirectangularReflectionMapping;
    scene.background = this.rt.texture;
    scene.backgroundIntensity = 1;

    // stars on a sphere around the camera, mostly above the horizon
    const N = 4200;
    const pos = new Float32Array(N * 3);
    const size = new Float32Array(N);
    const bright = new Float32Array(N);
    let seed = 1337;
    const rnd = () => {
      seed = (seed * 16807) % 2147483647;
      return seed / 2147483647;
    };
    for (let i = 0; i < N; i++) {
      const u = rnd() * 2 - 1;
      const y = 0.02 + Math.pow(rnd(), 0.8) * 0.98;
      const phi = Math.acos(Math.max(-1, Math.min(1, u))) * 2;
      const r = Math.sqrt(1 - y * y);
      const R = 900;
      pos[i * 3] = Math.cos(phi) * r * R;
      pos[i * 3 + 1] = y * R;
      pos[i * 3 + 2] = Math.sin(phi) * r * R;
      const k = rnd();
      size[i] = 0.9 + k * k * 1.9;
      bright[i] = 0.18 + Math.pow(rnd(), 3) * 0.75;
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    g.setAttribute('aSize', new THREE.BufferAttribute(size, 1));
    g.setAttribute('aBright', new THREE.BufferAttribute(bright, 1));
    this.starMat = new THREE.ShaderMaterial({
      vertexShader: STAR_VERT,
      fragmentShader: STAR_FRAG,
      uniforms: { uPixelRatio: { value: renderer.getPixelRatio() } },
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });
    this.stars = new THREE.Points(g, this.starMat);
    this.stars.frustumCulled = false;
    this.stars.renderOrder = -10;
    scene.add(this.stars);
  }

  /** Keep the starfield centred on the camera (stars sit at infinity); slow drift unless reduced motion. */
  update(camera: THREE.Camera, pixelRatio: number, wallT: number, reduced: boolean) {
    this.stars.position.copy(camera.position);
    this.stars.rotation.y = reduced ? 0 : wallT * 0.0015;
    this.starMat.uniforms.uPixelRatio!.value = pixelRatio;
  }

  dispose(scene: THREE.Scene) {
    if (scene.background === this.rt.texture) scene.background = null;
    scene.remove(this.stars);
    this.stars.geometry.dispose();
    this.starMat.dispose();
    this.rt.dispose();
  }
}
