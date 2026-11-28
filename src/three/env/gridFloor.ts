import * as THREE from 'three';
import { FRAG_TAIL, PRISTINE_GRID } from './glsl';
import { HORIZON } from './sky';

const VERT = /* glsl */ `
  varying vec3 vWorld;
  void main() {
    vec4 w = modelMatrix * vec4(position, 1.0);
    vWorld = w.xyz;
    gl_Position = projectionMatrix * viewMatrix * w;
  }
`;

const FRAG = /* glsl */ `
  varying vec3 vWorld;
  uniform vec2 uOrigin;   // render → world offset, so the pattern is continuous across origin shifts
  uniform vec3 uCam;
  uniform vec2 uCar;
  uniform vec3 uBase;
  uniform vec3 uMinor;
  uniform vec3 uMajor;
  uniform vec3 uHorizon;
  uniform vec3 uPool;
  ${PRISTINE_GRID}
  void main() {
    vec2 wp = vWorld.xz + uOrigin;
    float dist = length(vWorld.xz - uCam.xz);
    float minor = pristineGrid(wp, vec2(0.018));
    float major = pristineGrid(wp / 10.0, vec2(0.011));
    float minorFade = 1.0 - smoothstep(14.0, 55.0, dist);
    float majorFade = 1.0 - smoothstep(90.0, 520.0, dist);
    vec3 col = uBase;
    col += uMinor * minor * minorFade;
    col += uMajor * major * majorFade;
    float dc = length(vWorld.xz - uCar);
    col += uPool * exp(-dc * dc / 46.0);
    float haze = smoothstep(40.0, 1300.0, dist);
    col = mix(col, uHorizon, pow(haze, 0.75));
    gl_FragColor = vec4(col, 1.0);
    ${FRAG_TAIL}
  }
`;

/**
 * The "computer zone" floor: an opaque plane that follows the camera, with anti-aliased minor (1 m) and
 * major (10 m) lines fading with distance into a horizon haze that matches the sky bake.
 */
export class GridFloor {
  readonly mesh: THREE.Mesh;
  private mat: THREE.ShaderMaterial;
  /** Floor sits just below the lane so the translucent lane never z-fights with it. */
  static readonly Y = -0.04;

  constructor(scene: THREE.Scene) {
    const g = new THREE.PlaneGeometry(4200, 4200, 1, 1);
    g.rotateX(-Math.PI / 2);
    this.mat = new THREE.ShaderMaterial({
      vertexShader: VERT,
      fragmentShader: FRAG,
      uniforms: {
        uOrigin: { value: new THREE.Vector2() },
        uCam: { value: new THREE.Vector3() },
        uCar: { value: new THREE.Vector2() },
        uBase: { value: new THREE.Color(0.0045, 0.008, 0.018) },
        uMinor: { value: new THREE.Color(0.022, 0.05, 0.11) },
        uMajor: { value: new THREE.Color(0.035, 0.09, 0.2) },
        uHorizon: { value: HORIZON.clone().multiplyScalar(1.15) },
        uPool: { value: new THREE.Color(0.012, 0.03, 0.06) },
      },
    });
    this.mesh = new THREE.Mesh(g, this.mat);
    this.mesh.position.y = GridFloor.Y;
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = -5;
    scene.add(this.mesh);
  }

  update(camera: THREE.Camera, originX: number, originZ: number, carX: number, carZ: number) {
    this.mesh.position.x = camera.position.x;
    this.mesh.position.z = camera.position.z;
    const u = this.mat.uniforms;
    (u.uOrigin!.value as THREE.Vector2).set(originX, originZ);
    (u.uCam!.value as THREE.Vector3).copy(camera.position);
    (u.uCar!.value as THREE.Vector2).set(carX, carZ);
  }

  dispose(scene: THREE.Scene) {
    scene.remove(this.mesh);
    this.mesh.geometry.dispose();
    this.mat.dispose();
  }
}
