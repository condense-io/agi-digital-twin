import * as THREE from 'three';
import type { LandmarkGeometry, ObstacleGeometry, RoadFeature } from '@/core/contracts';
import { VEHICLE } from '@/core/vehicleSpec';
import { TOKENS } from '@/ui/tokens';
import { FRAG_TAIL } from './glsl';
import type { TrackSample, TrackSampler } from './trackSampler';

const WRAP = /* glsl */ `
  uniform float uCarS;
  uniform float uLength;
  uniform float uClosed;
  uniform float uDir;     // +1 driving forward, -1 reversing: "ahead" follows the direction of travel
  float wrapDs(float ds) { return uClosed > 0.5 ? mod(ds + 0.5 * uLength, uLength) - 0.5 * uLength : ds; }
`;

const LANE_VERT = /* glsl */ `
  attribute float aSide;
  attribute float aS;
  varying float vSide;
  varying float vS;
  varying float vDist;
  void main() {
    vSide = aSide;
    vS = aS;
    vec4 w = modelMatrix * vec4(position, 1.0);
    vDist = distance(w.xyz, cameraPosition);
    gl_Position = projectionMatrix * viewMatrix * w;
  }
`;

const LANE_FRAG = /* glsl */ `
  varying float vSide;
  varying float vS;
  varying float vDist;
  uniform float uHalfWidth;
  uniform float uFlow;
  uniform vec3 uFill;
  uniform vec3 uEdge;
  uniform vec3 uChev;
  ${WRAP}
  float line(float d, float w) {
    float fw = fwidth(d) * 1.2;
    return 1.0 - smoothstep(w, w + fw, d);
  }
  void main() {
    float fromCentre = abs(vSide) * uHalfWidth;
    float fromEdge = uHalfWidth - fromCentre;
    float ds = wrapDs(vS - uCarS) * uDir;
    float ahead = smoothstep(-6.0, 0.0, ds) * (1.0 - smoothstep(12.0, 95.0, ds));
    float near = 1.0 - smoothstep(30.0, 180.0, abs(ds));

    float edge = line(fromEdge, 0.022);
    float edgeSoft = exp(-fromEdge * 2.6) * 0.5;
    float guide = line(abs(fromEdge - 0.42), 0.012) * 0.55;
    float dash = step(0.62, fract(vS / 7.5));
    float centre = line(fromCentre, 0.025) * dash * 0.6;

    // chevron apex points along the direction of travel; the pattern flows with distance travelled
    float q = vS + uDir * 0.62 * fromCentre - uFlow;
    float ph = fract(q / 3.2);
    float chev = smoothstep(0.0, 0.05, ph) * (1.0 - smoothstep(0.16, 0.26, ph));
    float chevMask = (1.0 - smoothstep(uHalfWidth * 0.55, uHalfWidth * 0.8, fromCentre)) * smoothstep(-3.0, 4.0, ds) * (1.0 - smoothstep(28.0, 75.0, ds));

    vec3 col = uFill * (0.55 + 0.6 * ahead);
    col += uChev * chev * chevMask * 0.6;
    col += uEdge * (edge * (0.32 + 0.9 * ahead + 0.25 * near) + edgeSoft * (0.12 + 0.25 * ahead) + guide * 0.18 + centre * 0.22);
    float a = 0.30 + 0.12 * ahead + edge * 0.6 + edgeSoft * 0.2 + chev * chevMask * 0.35 + guide * 0.2 + centre * 0.3;
    float fade = 1.0 - smoothstep(150.0, 420.0, vDist);
    gl_FragColor = vec4(col, clamp(a, 0.0, 1.0) * fade);
    ${FRAG_TAIL}
  }
`;

const FEAT_VERT = /* glsl */ `
  attribute vec4 aF;      // along 0..1, across -1..1, feature start s, kind
  varying vec4 vF;
  varying float vDist;
  void main() {
    vF = aF;
    vec4 w = modelMatrix * vec4(position, 1.0);
    vDist = distance(w.xyz, cameraPosition);
    gl_Position = projectionMatrix * viewMatrix * w;
  }
`;

// kind: 0 ridge (hump / breaker), 1 pothole, 2 rumble strip
const FEAT_FRAG = /* glsl */ `
  varying vec4 vF;
  varying float vDist;
  uniform vec3 uCyan;
  uniform vec3 uAmber;
  uniform vec3 uViolet;
  ${WRAP}
  void main() {
    float along = vF.x;
    float across = vF.y;
    float ds = wrapDs(vF.z - uCarS) * uDir;
    float approach = (1.0 - smoothstep(4.0, 46.0, ds)) * step(-6.0, ds);
    float fade = 1.0 - smoothstep(130.0, 320.0, vDist);
    vec3 col;
    float a;
    if (vF.w < 0.5) {
      // holographic energy ridge
      float crest = exp(-pow((along - 0.5) * 6.0, 2.0));
      float edges = smoothstep(0.86, 0.99, abs(across));
      float q = along * 2.6 + abs(across) * 1.9;
      float ph = fract(q);
      float chev = smoothstep(0.38, 0.46, ph) * (1.0 - smoothstep(0.54, 0.62, ph));
      float rim = smoothstep(0.0, 0.06, along) * (1.0 - smoothstep(0.06, 0.14, along)) + smoothstep(0.86, 0.94, along) * (1.0 - smoothstep(0.94, 1.0, along));
      vec3 base = mix(uCyan, uAmber, approach);
      float lines = max(max(chev, edges), rim);
      float glow = 0.18 + 0.75 * crest + 0.9 * lines;
      col = base * glow * (0.5 + 0.6 * approach);
      a = 0.07 + 0.2 * crest + 0.55 * lines + 0.06 * approach;
    } else if (vF.w < 1.5) {
      // pothole: dark well with an inward glow at the rim
      float r = length(vec2(along * 2.0 - 1.0, across));
      float rim = smoothstep(0.62, 0.96, r) * (1.0 - smoothstep(0.96, 1.0, r));
      float well = 1.0 - smoothstep(0.85, 1.0, r);
      col = uViolet * rim * (0.6 + 1.5 * approach);
      a = clamp(well * 0.78 + rim * 0.6, 0.0, 1.0);
    } else {
      float strip = 1.0 - smoothstep(0.75, 1.0, abs(across));
      col = mix(uCyan, uAmber, approach) * (0.5 + 0.9 * approach);
      a = (0.35 + 0.3 * approach) * strip;
    }
    gl_FragColor = vec4(col, a * fade);
    ${FRAG_TAIL}
  }
`;

const ridgeKinds = new Set<RoadFeature['kind']>(['hump', 'breaker']);
const s0: TrackSample = { x: 0, y: 0, z: 0, yaw: 0 };

function lateralPoint(t: TrackSampler, s: number, d: number, y: number, out: number[]) {
  t.sample(s, s0);
  out.push(s0.x + Math.cos(s0.yaw) * d, s0.y + y, s0.z - Math.sin(s0.yaw) * d);
}

/**
 * The glowing "data lane" along TrackGeometry: translucent ribbon, bright edges, a dashed centre data
 * line and chevrons flowing with distance travelled. Road features are holographic and share one
 * material (one draw call); the bay is a wireframe box.
 */
export class DataLane {
  readonly group = new THREE.Group();
  private laneMat: THREE.ShaderMaterial;
  private featMat: THREE.ShaderMaterial;
  private bayMat: THREE.LineBasicMaterial;
  private bayFillMat: THREE.MeshBasicMaterial;
  /** obstacles the parking sensors and the radar see (bay wall, soft target) and the radar's map landmarks */
  private obstacleMat: THREE.LineBasicMaterial;
  private obstacleFillMat: THREE.MeshBasicMaterial;
  private landmarkMat: THREE.LineBasicMaterial;
  private meshes: THREE.Object3D[] = [];
  private bays: { s: number; length: number }[] = [];
  private track: TrackSampler | null = null;

  constructor(world: THREE.Group) {
    world.add(this.group);
    const shared = { uCarS: { value: 0 }, uLength: { value: 1 }, uClosed: { value: 0 }, uDir: { value: 1 } };
    this.laneMat = new THREE.ShaderMaterial({
      vertexShader: LANE_VERT,
      fragmentShader: LANE_FRAG,
      uniforms: {
        ...shared,
        uHalfWidth: { value: 3.5 },
        uFlow: { value: 0 },
        uFill: { value: new THREE.Color(0.012, 0.04, 0.095) },
        uEdge: { value: new THREE.Color(TOKENS.twin).multiplyScalar(1.25) },
        uChev: { value: new THREE.Color(TOKENS.accent).multiplyScalar(0.55) },
      },
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
      polygonOffset: true,
      polygonOffsetFactor: -1,
      polygonOffsetUnits: -2,
    });
    this.featMat = new THREE.ShaderMaterial({
      vertexShader: FEAT_VERT,
      fragmentShader: FEAT_FRAG,
      uniforms: {
        uCarS: shared.uCarS,
        uLength: shared.uLength,
        uClosed: shared.uClosed,
        uDir: shared.uDir,
        uCyan: { value: new THREE.Color(TOKENS.twin).multiplyScalar(0.7) },
        uAmber: { value: new THREE.Color('#FFB347').multiplyScalar(0.78) },
        uViolet: { value: new THREE.Color('#7C83FF').multiplyScalar(0.9) },
      },
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
      polygonOffset: true,
      polygonOffsetFactor: -2,
      polygonOffsetUnits: -4,
    });
    this.bayMat = new THREE.LineBasicMaterial({ color: new THREE.Color(TOKENS.accent), transparent: true, opacity: 0.9, toneMapped: false });
    this.obstacleMat = new THREE.LineBasicMaterial({ color: new THREE.Color('#FFB347').multiplyScalar(0.95), transparent: true, opacity: 0.85, toneMapped: false });
    this.obstacleFillMat = new THREE.MeshBasicMaterial({
      color: new THREE.Color('#FFB347').multiplyScalar(0.18),
      transparent: true,
      opacity: 0.35,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    this.landmarkMat = new THREE.LineBasicMaterial({ color: new THREE.Color(TOKENS.textLo), transparent: true, opacity: 0.55, toneMapped: false });
    this.bayFillMat = new THREE.MeshBasicMaterial({
      color: new THREE.Color(TOKENS.accent).multiplyScalar(0.25),
      transparent: true,
      opacity: 0.22,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
  }

  setTrack(track: TrackSampler | null, features: RoadFeature[], obstacles: readonly ObstacleGeometry[] = [], landmarks: readonly LandmarkGeometry[] = []) {
    for (const m of this.meshes) {
      this.group.remove(m);
      if (m instanceof THREE.Mesh || m instanceof THREE.LineSegments) m.geometry.dispose();
    }
    this.meshes = [];
    this.bays = [];
    this.track = track;
    if (!track || track.n < 2) return;
    const u = this.laneMat.uniforms;
    u.uLength!.value = track.length;
    u.uClosed!.value = track.closed ? 1 : 0;
    u.uHalfWidth!.value = track.halfWidth;
    const hw = track.halfWidth;

    // ── ribbon
    const count = track.closed ? track.n + 1 : track.n;
    const pos = new Float32Array(count * 2 * 3);
    const side = new Float32Array(count * 2);
    const sArr = new Float32Array(count * 2);
    for (let k = 0; k < count; k++) {
      const s = k * track.step;
      track.sample(Math.min(s, track.closed ? s : (track.n - 1) * track.step), s0);
      const nx = Math.cos(s0.yaw);
      const nz = -Math.sin(s0.yaw);
      pos.set([s0.x + nx * hw, s0.y, s0.z + nz * hw, s0.x - nx * hw, s0.y, s0.z - nz * hw], k * 6);
      side[k * 2] = 1;
      side[k * 2 + 1] = -1;
      sArr[k * 2] = s;
      sArr[k * 2 + 1] = s;
    }
    const idx: number[] = [];
    for (let k = 0; k < count - 1; k++) {
      const a = k * 2;
      idx.push(a, a + 1, a + 2, a + 1, a + 3, a + 2);
    }
    const lane = new THREE.BufferGeometry();
    lane.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    lane.setAttribute('aSide', new THREE.BufferAttribute(side, 1));
    lane.setAttribute('aS', new THREE.BufferAttribute(sArr, 1));
    lane.setIndex(idx);
    lane.computeBoundingSphere();
    const laneMesh = new THREE.Mesh(lane, this.laneMat);
    laneMesh.renderOrder = 1;
    this.add(laneMesh);

    // ── features: ridges, potholes, rumble strips (one geometry, one draw call)
    const fp: number[] = [];
    const fa: number[] = [];
    const fi: number[] = [];
    const quad = (corners: number[], attrs: number[][]) => {
      const base = fp.length / 3;
      fp.push(...corners);
      for (const a of attrs) fa.push(...a);
      fi.push(base, base + 1, base + 2, base + 1, base + 3, base + 2);
    };
    for (const f of features) {
      if (ridgeKinds.has(f.kind)) {
        const M = 18;
        const base = fp.length / 3;
        const w = hw - 0.12;
        for (let k = 0; k <= M; k++) {
          const x = k / M;
          const h = Math.max(0, f.height) * 0.5 * (1 - Math.cos(2 * Math.PI * x)) + 0.008;
          lateralPoint(track, f.s + x * f.length, w, h, fp);
          lateralPoint(track, f.s + x * f.length, -w, h, fp);
          fa.push(x, 1, f.s, 0, x, -1, f.s, 0);
        }
        for (let k = 0; k < M; k++) {
          const a = base + k * 2;
          fi.push(a, a + 1, a + 2, a + 1, a + 3, a + 2);
        }
      } else if (f.kind === 'pothole') {
        const tw = VEHICLE.track / 2;
        const dc = f.side === 'left' ? tw : f.side === 'right' ? -tw : 0;
        const len = f.length + 0.5;
        const half = 0.55;
        const sA = f.s - 0.25;
        const c: number[] = [];
        lateralPoint(track, sA, dc + half, 0.012, c);
        lateralPoint(track, sA, dc - half, 0.012, c);
        lateralPoint(track, sA + len, dc + half, 0.012, c);
        lateralPoint(track, sA + len, dc - half, 0.012, c);
        quad(c, [
          [0, 1, f.s, 1],
          [0, -1, f.s, 1],
          [1, 1, f.s, 1],
          [1, -1, f.s, 1],
        ]);
      } else if (f.kind === 'rumble') {
        for (let x = 0; x < f.length; x += 0.5) {
          const c: number[] = [];
          const w = hw - 0.35;
          lateralPoint(track, f.s + x, w, 0.01, c);
          lateralPoint(track, f.s + x, -w, 0.01, c);
          lateralPoint(track, f.s + x + 0.11, w, 0.01, c);
          lateralPoint(track, f.s + x + 0.11, -w, 0.01, c);
          quad(c, [
            [0, 1, f.s, 2],
            [0, -1, f.s, 2],
            [1, 1, f.s, 2],
            [1, -1, f.s, 2],
          ]);
        }
      } else if (f.kind === 'bay') {
        this.addBay(track, f, hw);
      }
    }
    if (fi.length) {
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(fp), 3));
      g.setAttribute('aF', new THREE.BufferAttribute(new Float32Array(fa), 4));
      g.setIndex(fi);
      g.computeBoundingSphere();
      const m = new THREE.Mesh(g, this.featMat);
      m.renderOrder = 2;
      this.add(m);
    }

    // ── obstacles the parking sensors and the radar range (bay wall, soft target): amber wireframe boxes with a
    //    faint fill, all in two draws
    if (obstacles.length) {
      const edges: number[] = [];
      const faces: number[] = [];
      const fidx: number[] = [];
      for (const o of obstacles) {
        const c = Math.cos(o.yaw);
        const sn = Math.sin(o.yaw);
        const at = (lx: number, lz: number, y: number) => [o.x + lx * c + lz * sn, y, o.z - lx * sn + lz * c];
        const hw = o.width / 2;
        const hd = o.depth / 2;
        const ring = (y: number) => [at(hw, hd, y), at(-hw, hd, y), at(-hw, -hd, y), at(hw, -hd, y)];
        const lo = ring(0.02);
        const hi = ring(o.height);
        for (let i = 0; i < 4; i++) {
          const j = (i + 1) % 4;
          edges.push(...lo[i]!, ...lo[j]!, ...hi[i]!, ...hi[j]!, ...lo[i]!, ...hi[i]!);
        }
        const base = faces.length / 3;
        for (const p of [...lo, ...hi]) faces.push(...p);
        for (const [a, b, cc, d] of [
          [0, 1, 5, 4],
          [1, 2, 6, 5],
          [2, 3, 7, 6],
          [3, 0, 4, 7],
          [4, 5, 6, 7],
        ] as const)
          fidx.push(base + a, base + b, base + cc, base + a, base + cc, base + d);
      }
      const eg = new THREE.BufferGeometry();
      eg.setAttribute('position', new THREE.BufferAttribute(new Float32Array(edges), 3));
      const lines = new THREE.LineSegments(eg, this.obstacleMat);
      lines.renderOrder = 3;
      this.add(lines);
      const fg = new THREE.BufferGeometry();
      fg.setAttribute('position', new THREE.BufferAttribute(new Float32Array(faces), 3));
      fg.setIndex(fidx);
      const fill = new THREE.Mesh(fg, this.obstacleFillMat);
      fill.renderOrder = 1;
      this.add(fill);
    }

    // ── the radar's map landmarks: thin posts (a sign carries a small plate), one draw
    if (landmarks.length) {
      const seg: number[] = [];
      for (const l of landmarks) {
        const h = l.kind === 'sign' ? 1.9 : 1.3;
        seg.push(l.x, 0.02, l.z, l.x, h, l.z);
        if (l.kind === 'sign') {
          const w = 0.22;
          seg.push(l.x - w, h, l.z, l.x + w, h, l.z, l.x - w, h - 0.3, l.z, l.x + w, h - 0.3, l.z, l.x - w, h, l.z, l.x - w, h - 0.3, l.z, l.x + w, h, l.z, l.x + w, h - 0.3, l.z);
        } else seg.push(l.x - 0.08, h, l.z, l.x + 0.08, h, l.z);
      }
      const lg = new THREE.BufferGeometry();
      lg.setAttribute('position', new THREE.BufferAttribute(new Float32Array(seg), 3));
      const posts = new THREE.LineSegments(lg, this.landmarkMat);
      posts.renderOrder = 2;
      this.add(posts);
    }
  }

  private addBay(track: TrackSampler, f: RoadFeature, hw: number) {
    const W = 2.8;
    const H = 1.25;
    const dc = f.side === 'left' ? hw + W / 2 + 0.05 : f.side === 'right' ? -(hw + W / 2 + 0.05) : 0;
    const corners = (s: number, d: number, y: number) => {
      const o: number[] = [];
      lateralPoint(track, s, d, y, o);
      return o;
    };
    const sA = f.s;
    const sB = f.s + f.length;
    const pts = [
      corners(sA, dc + W / 2, 0.02),
      corners(sA, dc - W / 2, 0.02),
      corners(sB, dc - W / 2, 0.02),
      corners(sB, dc + W / 2, 0.02),
    ];
    const top = pts.map((p) => [p[0]!, p[1]! + H, p[2]!]);
    const seg: number[] = [];
    for (let i = 0; i < 4; i++) {
      const a = pts[i]!;
      const b = pts[(i + 1) % 4]!;
      const ta = top[i]!;
      const tb = top[(i + 1) % 4]!;
      seg.push(...a, ...b, ...ta, ...tb, ...a, ...ta);
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(seg), 3));
    const lines = new THREE.LineSegments(g, this.bayMat);
    lines.renderOrder = 3;
    this.add(lines);
    const fill = new THREE.BufferGeometry();
    fill.setAttribute('position', new THREE.BufferAttribute(new Float32Array([...pts[0]!, ...pts[1]!, ...pts[3]!, ...pts[2]!]), 3));
    fill.setIndex([0, 1, 2, 1, 3, 2]);
    const fm = new THREE.Mesh(fill, this.bayFillMat);
    fm.renderOrder = 1;
    this.add(fm);
    this.bays.push({ s: f.s, length: f.length });
  }

  private add(o: THREE.Object3D) {
    this.meshes.push(o);
    this.group.add(o);
  }

  /** carS: the car's distance along the track; flow: chevron phase source (distance travelled). */
  update(carS: number, travelled: number, reduced: boolean, reversing: boolean) {
    const t = this.track;
    const sN = t ? t.norm(carS) : carS;
    this.laneMat.uniforms.uCarS!.value = sN;
    this.laneMat.uniforms.uDir!.value = reversing ? -1 : 1;
    this.laneMat.uniforms.uFlow!.value = reduced ? 0 : (travelled * 0.35) % 3.2;
    // bay glows brighter while the car manoeuvres into it
    let k = 0.6;
    for (const b of this.bays) {
      const d = t ? Math.abs(t.delta(sN, b.s + b.length / 2)) : Infinity;
      k = Math.max(k, 1.6 - Math.min(1, d / 25));
    }
    this.bayMat.color.set(TOKENS.accent).multiplyScalar(k);
  }

  dispose() {
    this.setTrack(null, []);
    this.group.parent?.remove(this.group);
    this.laneMat.dispose();
    this.featMat.dispose();
    this.bayMat.dispose();
    this.bayFillMat.dispose();
    this.obstacleMat.dispose();
    this.obstacleFillMat.dispose();
    this.landmarkMat.dispose();
  }
}
