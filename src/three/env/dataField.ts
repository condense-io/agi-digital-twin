import * as THREE from 'three';
import { TOKENS } from '@/ui/tokens';
import { FRAG_TAIL } from './glsl';
import type { TrackSampler } from './trackSampler';

const P_VERT = /* glsl */ `
  attribute vec3 aSeed;
  attribute float aSpeed;
  uniform vec3 uCam;
  uniform vec3 uOriginW;
  uniform vec3 uBox;
  uniform float uTime;
  uniform float uPixelRatio;
  varying float vAlpha;
  varying float vTint;
  void main() {
    vec3 base = aSeed * uBox;
    float y = mod(base.y + uTime * aSpeed, uBox.y);
    vec3 camW = uCam + uOriginW;
    vec3 rel = mod(base - camW + uBox * 0.5, uBox) - uBox * 0.5;
    vec3 p = vec3(uCam.x + rel.x, 0.25 + y, uCam.z + rel.z);
    vec4 mv = viewMatrix * vec4(p, 1.0);
    gl_Position = projectionMatrix * mv;
    float d = length(rel.xz);
    float k = fract(aSeed.x * 91.7 + aSeed.z * 13.3);
    vAlpha = smoothstep(82.0, 26.0, d) * smoothstep(1.5, 7.0, -mv.z) * (0.25 + 0.75 * k) * smoothstep(0.0, 2.0, y) * smoothstep(uBox.y, uBox.y - 6.0, y);
    vTint = fract(aSeed.y * 37.1);
    gl_PointSize = (1.1 + 1.7 * fract(aSeed.z * 53.1)) * uPixelRatio * clamp(22.0 / -mv.z, 0.55, 1.5);
  }
`;
const P_FRAG = /* glsl */ `
  uniform vec3 uColA;
  uniform vec3 uColB;
  varying float vAlpha;
  varying float vTint;
  void main() {
    vec2 c = gl_PointCoord * 2.0 - 1.0;
    float a = smoothstep(1.0, 0.1, dot(c, c)) * vAlpha;
    gl_FragColor = vec4(mix(uColA, uColB, step(0.72, vTint)) * 0.55, a);
    ${FRAG_TAIL}
  }
`;

const C_VERT = /* glsl */ `
  attribute vec4 aCol;    // world x, world z, height, width
  attribute vec3 aColor;
  attribute float aPhase;
  varying vec2 vUv;
  varying vec3 vColor;
  varying float vFade;
  varying float vH;
  varying float vPhase;
  void main() {
    vec3 base = (modelMatrix * vec4(aCol.x, 0.0, aCol.y, 1.0)).xyz;
    vec3 toCam = cameraPosition - base;
    toCam.y = 0.0;
    float d = length(toCam);
    vec3 dir = toCam / max(d, 1e-3);
    vec3 right = vec3(dir.z, 0.0, -dir.x);
    vec3 p = base + right * position.x * aCol.w + vec3(0.0, (position.y + 0.5) * aCol.z, 0.0);
    vUv = position.xy + 0.5;
    vColor = aColor;
    vH = aCol.z;
    vPhase = aPhase;
    vFade = smoothstep(460.0, 150.0, d) * smoothstep(8.0, 30.0, d);
    gl_Position = projectionMatrix * viewMatrix * vec4(p, 1.0);
  }
`;
const C_FRAG = /* glsl */ `
  uniform float uTime;
  varying vec2 vUv;
  varying vec3 vColor;
  varying float vFade;
  varying float vH;
  varying float vPhase;
  void main() {
    float across = 1.0 - abs(vUv.x * 2.0 - 1.0);
    float core = across * across * across;
    float h = vUv.y;
    float grad = (1.0 - h) * (1.0 - h) * 0.75 + 0.04;
    float pk = fract(h * vH * 0.06 - uTime * 0.22 + vPhase);
    float packets = smoothstep(0.9, 0.97, pk) * (1.0 - smoothstep(0.97, 1.0, pk)) * (1.0 - h * 0.6);
    vec3 col = vColor * core * (grad + packets * 1.1);
    gl_FragColor = vec4(col * vFade, 1.0);
    ${FRAG_TAIL}
  }
`;

/**
 * Floating data particles (camera-wrapped, world-anchored so they give parallax) and tall data columns
 * scattered around the track with packets climbing them. Purely decorative; frozen under reduced motion.
 */
export class DataField {
  readonly particles: THREE.Points;
  private pMat: THREE.ShaderMaterial;
  private columns: THREE.Mesh | null = null;
  private cMat: THREE.ShaderMaterial;

  constructor(
    scene: THREE.Scene,
    private world: THREE.Group,
  ) {
    const N = 1300;
    const seed = new Float32Array(N * 3);
    const speed = new Float32Array(N);
    let s = 7;
    const rnd = () => {
      s = (s * 16807) % 2147483647;
      return s / 2147483647;
    };
    for (let i = 0; i < N; i++) {
      seed[i * 3] = rnd();
      seed[i * 3 + 1] = rnd();
      seed[i * 3 + 2] = rnd();
      speed[i] = 0.15 + rnd() * 0.45;
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(N * 3), 3));
    g.setAttribute('aSeed', new THREE.BufferAttribute(seed, 3));
    g.setAttribute('aSpeed', new THREE.BufferAttribute(speed, 1));
    this.pMat = new THREE.ShaderMaterial({
      vertexShader: P_VERT,
      fragmentShader: P_FRAG,
      uniforms: {
        uCam: { value: new THREE.Vector3() },
        uOriginW: { value: new THREE.Vector3() },
        uBox: { value: new THREE.Vector3(170, 28, 170) },
        uTime: { value: 0 },
        uPixelRatio: { value: 1 },
        uColA: { value: new THREE.Color(TOKENS.twin) },
        uColB: { value: new THREE.Color(TOKENS.accent) },
      },
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });
    this.particles = new THREE.Points(g, this.pMat);
    this.particles.frustumCulled = false;
    scene.add(this.particles);

    this.cMat = new THREE.ShaderMaterial({
      vertexShader: C_VERT,
      fragmentShader: C_FRAG,
      uniforms: { uTime: { value: 0 } },
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });
  }

  /** (Re)scatter the columns around a track so they never stand on the lane. */
  setTrack(track: TrackSampler | null) {
    if (this.columns) {
      this.world.remove(this.columns);
      this.columns.geometry.dispose();
      this.columns = null;
    }
    if (!track) return;
    const pts: [number, number][] = [];
    const sample = { x: 0, y: 0, z: 0, yaw: 0 };
    const span = track.closed ? track.length : (track.n - 1) * track.step;
    for (let s = 0; s < span; s += 8) {
      track.sample(s, sample);
      pts.push([sample.x, sample.z]);
    }
    let seed = 99;
    const rnd = () => {
      seed = (seed * 16807) % 2147483647;
      return seed / 2147483647;
    };
    const cols: number[] = [];
    const colors: number[] = [];
    const phases: number[] = [];
    const cA = new THREE.Color(TOKENS.twin);
    const cB = new THREE.Color(TOKENS.accent);
    let tries = 0;
    while (cols.length / 4 < 70 && tries++ < 2000) {
      const s = rnd() * span;
      track.sample(s, sample);
      const side = rnd() < 0.5 ? -1 : 1;
      const d = side * (16 + Math.pow(rnd(), 1.6) * 210);
      const x = sample.x + Math.cos(sample.yaw) * d;
      const z = sample.z - Math.sin(sample.yaw) * d;
      let min = Infinity;
      for (const [px, pz] of pts) min = Math.min(min, Math.hypot(px - x, pz - z));
      if (min < 14) continue;
      const h = 10 + Math.pow(rnd(), 1.4) * 60;
      const w = 0.35 + rnd() * 0.9;
      cols.push(x, z, h, w);
      const c = rnd() < 0.65 ? cA : cB;
      const k = 0.22 + rnd() * 0.35;
      colors.push(c.r * k, c.g * k, c.b * k);
      phases.push(rnd());
    }
    const plane = new THREE.PlaneGeometry(1, 1);
    const g = new THREE.InstancedBufferGeometry();
    g.index = plane.index;
    g.setAttribute('position', plane.getAttribute('position'));
    g.setAttribute('aCol', new THREE.InstancedBufferAttribute(new Float32Array(cols), 4));
    g.setAttribute('aColor', new THREE.InstancedBufferAttribute(new Float32Array(colors), 3));
    g.setAttribute('aPhase', new THREE.InstancedBufferAttribute(new Float32Array(phases), 1));
    g.instanceCount = cols.length / 4;
    this.columns = new THREE.Mesh(g, this.cMat);
    this.columns.frustumCulled = false;
    this.world.add(this.columns);
  }

  update(camera: THREE.Camera, originX: number, originZ: number, wallT: number, pixelRatio: number, reduced: boolean) {
    const u = this.pMat.uniforms;
    (u.uCam!.value as THREE.Vector3).copy(camera.position);
    (u.uOriginW!.value as THREE.Vector3).set(originX, 0, originZ);
    if (!reduced) u.uTime!.value = wallT;
    u.uPixelRatio!.value = pixelRatio;
    if (!reduced) this.cMat.uniforms.uTime!.value = wallT;
  }

  dispose(scene: THREE.Scene) {
    scene.remove(this.particles);
    this.particles.geometry.dispose();
    this.pMat.dispose();
    this.setTrack(null);
    this.cMat.dispose();
  }
}
