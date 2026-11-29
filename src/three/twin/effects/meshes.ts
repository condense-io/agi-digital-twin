/**
 * The two GPU objects of the effects layer, both in car-local space under one root that follows rig.body:
 *  - MarkerMesh: screen-constant SDF quads at part anchors (halo ring, isolated hatch, focus double ring), drawn in
 *    two passes like the sensor hotspots (through the body at 50 %, then depth-tested) = 2 draw calls in total.
 *  - FlowMesh: dashes moving along a lifted quadratic Bézier between two anchors = 1 draw call in total.
 * Instance data is written only on rebuild; per frame only uniforms change.
 */
import * as THREE from 'three';
import { FRAG_TAIL } from '@/three/env/glsl';
import type { EffectsFrame } from '@/three/twin/effectsApi';
import { DASHES_PER_FLOW, MAX_FLOWS, MAX_MARKERS, type FlowSlot, type MarkerSlot } from './active';
import { TONE_COLOR, TONE_GAIN } from './tones';

/** halo quad size, css px (the sensor dots are 44) */
export const MARKER_PX = 64;
/** flow dash size, css px */
export const DASH_PX = 9;
/** seconds a new halo pulses before it holds steady */
export const PULSE_S = 4;
/** dash travel speed, Bézier parameter per second (one pass in 2 s) */
export const FLOW_SPEED = 0.5;

const MARKER_VERT = /* glsl */ `
  attribute vec3 aColor;
  attribute vec4 aStyle;   // x kind (0 halo, 1 isolated, 2 focus), y onset (wall s), z size factor
  uniform vec2 uViewport;  // css px
  uniform float uSize;     // css px
  varying vec2 vUv;
  varying vec3 vColor;
  varying vec4 vStyle;
  void main() {
    vUv = position.xy * 2.0;
    vColor = aColor;
    vStyle = aStyle;
    vec4 clip = projectionMatrix * modelViewMatrix * instanceMatrix * vec4(0.0, 0.0, 0.0, 1.0);
    clip.xy += position.xy * uSize * aStyle.z / uViewport * 2.0 * clip.w;
    gl_Position = clip;
  }
`;

const MARKER_FRAG = /* glsl */ `
  uniform vec4 uState;     // x wall time (s), y reduced motion (0 / 1), z pulse length (s), w pass opacity
  varying vec2 vUv;
  varying vec3 vColor;
  varying vec4 vStyle;
  float band(float d, float w) { float aa = fwidth(d); return 1.0 - smoothstep(w - aa, w + aa, abs(d)); }
  void main() {
    float r = length(vUv);
    float a = 0.0;
    if (vStyle.x < 0.5) {
      float disc = (1.0 - smoothstep(0.0, 0.78, r)) * 0.28;
      float ring = band(r - 0.72, 0.06);
      float age = uState.x - vStyle.y;
      float pulsing = (1.0 - uState.y) * step(0.0, age) * step(age, uState.z);
      float ph = fract(age);
      float pulse = band(r - mix(0.72, 1.0, ph), 0.05) * (1.0 - ph) * pulsing;
      a = max(disc, max(ring, pulse * 0.8));
    } else if (vStyle.x < 1.5) {
      float ang = atan(vUv.y, vUv.x);
      float dash = step(0.5, fract(ang / 6.2831853 * 12.0));
      float ring = band(r - 0.74, 0.06) * dash;
      float hatch = step(0.5, fract((vUv.x + vUv.y) * 4.0)) * (1.0 - smoothstep(0.58, 0.62, r)) * 0.55;
      a = max(ring, hatch);
    } else {
      a = max(band(r - 0.86, 0.05), band(r - 0.62, 0.035));
    }
    if (a < 0.01) discard;
    gl_FragColor = vec4(vColor, a * uState.w);
    ${FRAG_TAIL}
  }
`;

const FLOW_VERT = /* glsl */ `
  attribute vec3 aA;
  attribute vec3 aB;
  attribute vec3 aC;
  attribute vec3 aColor;
  attribute float aPhase;
  uniform vec4 uState;     // x wall time (s), y reduced motion (0 / 1), z speed (Bézier parameter per s)
  uniform vec2 uViewport;
  uniform float uSize;
  varying vec2 vUv;
  varying vec3 vColor;
  varying float vAlpha;
  void main() {
    float u = uState.y > 0.5 ? aPhase : fract(aPhase + uState.x * uState.z);
    vec3 p = mix(mix(aA, aC, u), mix(aC, aB, u), u);
    vec4 clip = projectionMatrix * modelViewMatrix * vec4(p, 1.0);
    clip.xy += position.xy * uSize * (0.6 + 0.6 * u) / uViewport * 2.0 * clip.w;
    gl_Position = clip;
    vUv = position.xy * 2.0;
    vColor = aColor;
    vAlpha = smoothstep(0.0, 0.08, u) * (1.0 - smoothstep(0.92, 1.0, u));
  }
`;

const FLOW_FRAG = /* glsl */ `
  varying vec2 vUv;
  varying vec3 vColor;
  varying float vAlpha;
  void main() {
    float r = length(vUv);
    float aa = fwidth(r);
    float a = (1.0 - smoothstep(0.7 - aa, 0.7 + aa, r)) * vAlpha;
    if (a < 0.01) discard;
    gl_FragColor = vec4(vColor, a * 0.95);
    ${FRAG_TAIL}
  }
`;

const _m = new THREE.Matrix4();
const _col = new THREE.Color();

function quad(): THREE.InstancedBufferGeometry {
  const plane = new THREE.PlaneGeometry(1, 1);
  const g = new THREE.InstancedBufferGeometry();
  g.index = plane.index;
  g.setAttribute('position', plane.getAttribute('position'));
  plane.dispose();
  return g;
}

function dyn(n: number, size: number): THREE.InstancedBufferAttribute {
  const a = new THREE.InstancedBufferAttribute(new Float32Array(n * size), size);
  a.setUsage(THREE.DynamicDrawUsage);
  return a;
}

export class MarkerMesh {
  readonly geo = quad();
  readonly matBack: THREE.ShaderMaterial;
  readonly matFront: THREE.ShaderMaterial;
  readonly back: THREE.InstancedMesh;
  readonly front: THREE.InstancedMesh;
  private readonly aColor = dyn(MAX_MARKERS, 3);
  private readonly aStyle = dyn(MAX_MARKERS, 4);

  constructor(parent: THREE.Object3D) {
    this.geo.setAttribute('aColor', this.aColor);
    this.geo.setAttribute('aStyle', this.aStyle);
    // per-frame values live in vector uniforms: writing a fractional number into a plain { value } uniform boxes it
    const uniforms = (opacity: number) => ({
      uViewport: { value: new THREE.Vector2(1, 1) },
      uSize: { value: MARKER_PX },
      uState: { value: new THREE.Vector4(0, 0, PULSE_S, opacity) },
    });
    this.matBack = new THREE.ShaderMaterial({ vertexShader: MARKER_VERT, fragmentShader: MARKER_FRAG, uniforms: uniforms(0.5), transparent: true, depthWrite: false, depthTest: false });
    this.matFront = new THREE.ShaderMaterial({ vertexShader: MARKER_VERT, fragmentShader: MARKER_FRAG, uniforms: uniforms(1), transparent: true, depthWrite: false });
    this.back = new THREE.InstancedMesh(this.geo, this.matBack, MAX_MARKERS);
    this.front = new THREE.InstancedMesh(this.geo, this.matFront, MAX_MARKERS);
    this.back.instanceMatrix = this.front.instanceMatrix;
    this.front.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    for (const m of [this.back, this.front]) {
      m.count = 0;
      m.frustumCulled = false;
      m.name = 'dtwin_markers';
      parent.add(m);
    }
    this.back.renderOrder = 26;
    this.front.renderOrder = 27;
  }

  /** Rebuild-time write of every marker's position, colour and style. */
  write(markers: readonly MarkerSlot[], n: number): void {
    for (let i = 0; i < n; i++) {
      const s = markers[i]!;
      _m.makeTranslation(s.local.x, s.local.y, s.local.z);
      this.front.setMatrixAt(i, _m);
      _col.set(TONE_COLOR[s.tone]).multiplyScalar(TONE_GAIN[s.tone]);
      this.aColor.setXYZ(i, _col.r, _col.g, _col.b);
      this.aStyle.setXYZW(i, s.kind, s.onset, s.scale, 0);
    }
    this.front.count = this.back.count = n;
    this.front.instanceMatrix.needsUpdate = true;
    this.aColor.needsUpdate = true;
    this.aStyle.needsUpdate = true;
  }

  /** Per-frame uniforms (no allocation: reads the frame object, never passes doubles as arguments). */
  frame(f: EffectsFrame): void {
    for (let k = 0; k < 2; k++) {
      const u = (k === 0 ? this.matBack : this.matFront).uniforms;
      const st = u.uState!.value as THREE.Vector4;
      st.x = f.now;
      st.y = f.reduced ? 1 : 0;
      (u.uViewport!.value as THREE.Vector2).set(f.width, f.height);
    }
  }

  setVisible(v: boolean): void {
    this.back.visible = this.front.visible = v && this.front.count > 0;
  }

  dispose(): void {
    this.back.removeFromParent();
    this.front.removeFromParent();
    this.geo.dispose();
    this.matBack.dispose();
    this.matFront.dispose();
    this.front.dispose();
  }
}

export class FlowMesh {
  readonly geo = quad();
  readonly mat: THREE.ShaderMaterial;
  readonly mesh: THREE.Mesh;
  private readonly aA = dyn(MAX_FLOWS * DASHES_PER_FLOW, 3);
  private readonly aB = dyn(MAX_FLOWS * DASHES_PER_FLOW, 3);
  private readonly aC = dyn(MAX_FLOWS * DASHES_PER_FLOW, 3);
  private readonly aColor = dyn(MAX_FLOWS * DASHES_PER_FLOW, 3);
  private readonly aPhase = dyn(MAX_FLOWS * DASHES_PER_FLOW, 1);

  constructor(parent: THREE.Object3D) {
    this.geo.setAttribute('aA', this.aA);
    this.geo.setAttribute('aB', this.aB);
    this.geo.setAttribute('aC', this.aC);
    this.geo.setAttribute('aColor', this.aColor);
    this.geo.setAttribute('aPhase', this.aPhase);
    this.geo.instanceCount = 0;
    this.mat = new THREE.ShaderMaterial({
      vertexShader: FLOW_VERT,
      fragmentShader: FLOW_FRAG,
      uniforms: { uState: { value: new THREE.Vector4(0, 0, FLOW_SPEED, 0) }, uViewport: { value: new THREE.Vector2(1, 1) }, uSize: { value: DASH_PX } },
      transparent: true,
      depthWrite: false,
      depthTest: false,
    });
    this.mesh = new THREE.Mesh(this.geo, this.mat);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 28;
    this.mesh.name = 'dtwin_flows';
    parent.add(this.mesh);
  }

  write(flows: readonly FlowSlot[], n: number): void {
    let k = 0;
    for (let i = 0; i < n; i++) {
      const f = flows[i]!;
      _col.set(TONE_COLOR[f.tone]).multiplyScalar(TONE_GAIN[f.tone]);
      for (let d = 0; d < DASHES_PER_FLOW; d++, k++) {
        this.aA.setXYZ(k, f.a.x, f.a.y, f.a.z);
        this.aB.setXYZ(k, f.b.x, f.b.y, f.b.z);
        this.aC.setXYZ(k, f.c.x, f.c.y, f.c.z);
        this.aColor.setXYZ(k, _col.r, _col.g, _col.b);
        this.aPhase.setX(k, d / DASHES_PER_FLOW);
      }
    }
    this.geo.instanceCount = k;
    this.aA.needsUpdate = this.aB.needsUpdate = this.aC.needsUpdate = this.aColor.needsUpdate = this.aPhase.needsUpdate = true;
  }

  frame(f: EffectsFrame): void {
    const u = this.mat.uniforms;
    const st = u.uState!.value as THREE.Vector4;
    st.x = f.now;
    st.y = f.reduced ? 1 : 0;
    (u.uViewport!.value as THREE.Vector2).set(f.width, f.height);
  }

  setVisible(v: boolean): void {
    this.mesh.visible = v && this.geo.instanceCount > 0;
  }

  dispose(): void {
    this.mesh.removeFromParent();
    this.geo.dispose();
    this.mat.dispose();
  }
}
