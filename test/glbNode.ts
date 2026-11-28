import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import type * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js';
import type { ConceptManifest } from '@/three/car/gltfRig';

/**
 * Parse public/models/carconcept.glb in Node with three's own GLTFLoader + meshopt decoder.
 * Textures cannot decode without a DOM; the loader skips them (maps stay null), geometry is complete.
 */
export async function loadConceptInNode(): Promise<{ gltf: { scene: THREE.Group }; manifest: ConceptManifest }> {
  const g = globalThis as unknown as { self?: unknown };
  g.self ??= globalThis;
  const dir = fileURLToPath(new URL('../public/models/', import.meta.url));
  const buf = fs.readFileSync(`${dir}carconcept.glb`);
  const manifest = JSON.parse(fs.readFileSync(`${dir}carconcept.manifest.json`, 'utf8')) as ConceptManifest;
  const ab = buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength) as ArrayBuffer;
  const loader = new GLTFLoader();
  loader.setMeshoptDecoder(MeshoptDecoder);
  const err = console.error;
  const warn = console.warn;
  console.error = () => {};
  console.warn = () => {};
  try {
    const gltf = await new Promise<{ scene: THREE.Group }>((res, rej) => loader.parse(ab, '', res, rej));
    return { gltf, manifest };
  } finally {
    console.error = err;
    console.warn = warn;
  }
}
