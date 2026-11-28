import * as THREE from 'three';
import { FRAG_TAIL } from '@/three/env/glsl';
import { TOKENS } from '@/ui/tokens';
import { addPatch } from './batch';

/**
 * Twin ghost shell: additive cyan with a Fresnel rim, so the estimate reads as a silhouette (bright at
 * grazing angles, nearly clear face-on) instead of a flat tinted volume. Works on skinned batches.
 */
export function ghostShellMaterial(opts: { opacity?: number; power?: number } = {}): THREE.MeshBasicMaterial {
  const power = opts.power ?? 3;
  const m = new THREE.MeshBasicMaterial({
    color: TOKENS.twin,
    transparent: true,
    opacity: opts.opacity ?? 0.09,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
  });
  m.name = 'ghost_shell';
  const head = /* glsl */ `#include <common>
varying vec3 vGhostN;
varying vec3 vGhostV;`;
  addPatch(m, `ghost-fresnel:${power}`, (sh) => {
    sh.vertexShader = sh.vertexShader.replace('#include <common>', head).replace(
      '#include <project_vertex>',
      /* glsl */ `#include <project_vertex>
#ifdef USE_SKINNING
vGhostN = normalize( normalMatrix * objectNormal );
#else
vGhostN = normalize( normalMatrix * normal );
#endif
vGhostV = normalize( -mvPosition.xyz );`,
    );
    sh.fragmentShader = sh.fragmentShader.replace('#include <common>', head).replace(
      '#include <opaque_fragment>',
      /* glsl */ `float ghostF = pow( 1.0 - abs( dot( normalize( vGhostN ), normalize( vGhostV ) ) ), ${power.toFixed(2)} );
diffuseColor.a *= 0.04 + 1.5 * ghostF;
#include <opaque_fragment>`,
    );
  });
  return m;
}

/**
 * Solid cyan marks on the ghost wheels (spokes + rim notch) so the twin's wheel spin is legible.
 * Single-sided and facing outboard: the far-side wheels' marks are culled instead of showing through.
 */
export function ghostMarkMaterial(): THREE.MeshBasicMaterial {
  const m = new THREE.MeshBasicMaterial({
    color: new THREE.Color(TOKENS.twin).multiplyScalar(1.1),
    transparent: true,
    opacity: 0.85,
    depthWrite: false,
    toneMapped: false,
  });
  m.name = 'ghost_marks';
  return m;
}

/**
 * A cheap edge glow on clear-coat paint: Fresnel term added to the emissive radiance (no edge geometry).
 * Returns the uniform so x-ray can strengthen it while the paint fades.
 */
export function paintRim(mat: THREE.MeshStandardMaterial, color: THREE.ColorRepresentation, strength: number): { value: THREE.Color } {
  const u = { value: new THREE.Color(color).multiplyScalar(strength) };
  addPatch(mat, 'paint-rim', (sh) => {
    sh.uniforms.uRim = u;
    sh.fragmentShader = sh.fragmentShader.replace('#include <common>', '#include <common>\nuniform vec3 uRim;').replace(
      '#include <emissivemap_fragment>',
      /* glsl */ `#include <emissivemap_fragment>
{
  float rimF = 1.0 - abs( dot( normal, normalize( vViewPosition ) ) );
  totalEmissiveRadiance += uRim * rimF * rimF * rimF;
}`,
    );
  });
  return u;
}

/**
 * Per-group emissive from a uniform array, selected by the `aGroup` vertex attribute (one draw for many
 * independently lit parts: lamps, battery modules, sensor pods). Vertices with aGroup < 0 keep the
 * material's own emissive. `sweepGroup` (optional) scales that group's x about 0 by `sweep` (DRL intro).
 */
export function groupEmissive(mat: THREE.MeshStandardMaterial, n: number, key: string, sweepGroup = -1) {
  const glow = { value: Array.from({ length: n }, () => new THREE.Color(0, 0, 0)) };
  const sweep = { value: 1 };
  mat.userData.groupAttribute = true; // every batch using this material gets an aGroup attribute
  addPatch(mat, `group-emissive:${key}:${n}:${sweepGroup}`, (sh) => {
    sh.uniforms.uGlow = glow;
    sh.uniforms.uSweep = sweep;
    sh.vertexShader = sh.vertexShader
      .replace(
        '#include <common>',
        /* glsl */ `#include <common>
attribute float aGroup;
varying float vGroup;
uniform float uSweep;`,
      )
      .replace(
        '#include <begin_vertex>',
        /* glsl */ `#include <begin_vertex>
vGroup = aGroup;
${sweepGroup >= 0 ? `if ( abs( aGroup - ${sweepGroup}.0 ) < 0.5 ) transformed.x *= uSweep;` : ''}`,
      );
    sh.fragmentShader = sh.fragmentShader
      .replace(
        '#include <common>',
        /* glsl */ `#include <common>
uniform vec3 uGlow[ ${n} ];
varying float vGroup;`,
      )
      .replace(
        '#include <emissivemap_fragment>',
        /* glsl */ `#include <emissivemap_fragment>
if ( vGroup > -0.5 ) totalEmissiveRadiance = uGlow[ int( vGroup + 0.5 ) ];`,
      );
  });
  return { glow: glow.value, sweep };
}

const BEAM_VERT = /* glsl */ `
  varying vec2 vP;
  void main() {
    vP = position.xz;
    gl_Position = projectionMatrix * modelViewMatrix * vec4( position, 1.0 );
  }
`;
// Two soft lobes that start at the bumper and widen/fade down the road: the footprint of a pair of
// low beams on the ground. Additive, below the bloom threshold.
const BEAM_FRAG = /* glsl */ `
  varying vec2 vP;
  uniform vec3 uColor;
  uniform float uLevel;
  uniform float uZ0;
  uniform float uLampX;
  uniform float uReach;
  float lobe( vec2 p, float lx ) {
    float d = p.y - uZ0;
    if ( d <= 0.0 ) return 0.0;
    float w = 0.22 + d * 0.3;
    float dx = ( p.x - lx ) / w;
    float lat = exp( -dx * dx * 1.7 );
    float along = smoothstep( 0.0, 1.6, d ) * exp( -d / uReach );
    return lat * along;
  }
  void main() {
    float a = lobe( vP, uLampX ) + lobe( vP, -uLampX );
    // near-field: a short soft glow right under the nose
    float d = vP.y - uZ0;
    float near = exp( -pow( max( d, 0.0 ) / 0.9, 2.0 ) ) * smoothstep( -0.25, 0.25, d ) * exp( -pow( vP.x / 1.0, 2.0 ) );
    a = a / ( 1.0 + 0.55 * a ) + 0.18 * near;
    gl_FragColor = vec4( uColor * a * uLevel, 1.0 );
    ${FRAG_TAIL}
  }
`;

export interface BeamPool {
  mesh: THREE.Mesh;
  /** level: 0 off, 1 low beam, ~1.4 high beam; ground: root-local y of the road under the car */
  set(level: number, ground: number): void;
  dispose(): void;
}

/** Ground light-pool decal for the low beams (replaces the volumetric cones). Child of the rig root. */
export function beamPool(opts: { z0: number; lampX: number; length?: number; width?: number }): BeamPool {
  const len = opts.length ?? 11;
  const wid = opts.width ?? 7;
  const geo = new THREE.PlaneGeometry(wid, len, 1, 1);
  geo.rotateX(-Math.PI / 2);
  geo.translate(0, 0, opts.z0 - 0.6 + len / 2);
  const mat = new THREE.ShaderMaterial({
    vertexShader: BEAM_VERT,
    fragmentShader: BEAM_FRAG,
    uniforms: {
      uColor: { value: new THREE.Color('#9FC4FF').multiplyScalar(0.42) },
      uLevel: { value: 0 },
      uZ0: { value: opts.z0 },
      uLampX: { value: opts.lampX },
      uReach: { value: 4.2 },
    },
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
  });
  mat.name = 'beam_pool';
  const mesh = new THREE.Mesh(geo, mat);
  mesh.name = 'beam';
  mesh.renderOrder = 2;
  mesh.visible = false;
  mesh.raycast = () => {};
  mesh.userData.enabled = true;
  return {
    mesh,
    set(level, ground) {
      const u = mat.uniforms.uLevel!;
      u.value = level;
      mat.uniforms.uReach!.value = level > 1.2 ? 6.5 : 4.2;
      mesh.position.y = ground + 0.012;
      mesh.visible = level > 0.001 && mesh.userData.enabled !== false;
    },
    dispose() {
      geo.dispose();
      mat.dispose();
    },
  };
}
