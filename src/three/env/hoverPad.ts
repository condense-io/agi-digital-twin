import * as THREE from 'three';
import { TOKENS } from '@/ui/tokens';
import { FRAG_TAIL } from './glsl';

const VERT = /* glsl */ `
  varying vec2 vUv;
  void main() { vUv = uv * 2.0 - 1.0; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }
`;
// premultiplied: rgb adds the cyan levitation rim, alpha darkens what is below (contact shadow)
const FRAG = /* glsl */ `
  varying vec2 vUv;
  uniform vec3 uGlow;
  uniform float uStrength;
  void main() {
    float r = length(vUv);
    float shadow = (1.0 - smoothstep(0.15, 1.0, r)) * 0.62;
    float rim = exp(-pow((r - 0.78) * 5.5, 2.0)) * 0.55 + exp(-r * r * 3.0) * 0.18;
    gl_FragColor = vec4(uGlow * rim * uStrength, shadow * uStrength);
    ${FRAG_TAIL}
  }
`;

/** Soft contact shadow + faint cyan levitation glow under a floating car. Lives in the world group. */
export class HoverPad {
  readonly mesh: THREE.Mesh;
  private mat: THREE.ShaderMaterial;

  constructor(parent: THREE.Object3D) {
    const g = new THREE.PlaneGeometry(3.4, 5.6);
    g.rotateX(-Math.PI / 2);
    this.mat = new THREE.ShaderMaterial({
      vertexShader: VERT,
      fragmentShader: FRAG,
      uniforms: { uGlow: { value: new THREE.Color(TOKENS.twin).multiplyScalar(0.32) }, uStrength: { value: 1 } },
      transparent: true,
      premultipliedAlpha: true,
      depthWrite: false,
    });
    this.mesh = new THREE.Mesh(g, this.mat);
    this.mesh.renderOrder = 2;
    parent.add(this.mesh);
  }

  /** x, z, yaw: car root in world; groundY: lane elevation under the car; lift: hover height above it. */
  update(x: number, z: number, yaw: number, groundY: number, visible: boolean) {
    this.mesh.visible = visible;
    this.mesh.position.set(x, groundY + 0.016, z);
    this.mesh.rotation.y = yaw;
  }

  dispose() {
    this.mesh.parent?.remove(this.mesh);
    this.mesh.geometry.dispose();
    this.mat.dispose();
  }
}
