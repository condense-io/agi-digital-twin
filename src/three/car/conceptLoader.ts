import type * as THREE from 'three';
import type { ConceptManifest } from './gltfRig';
import type { CarRig, CarVariant } from './types';

export const CONCEPT_URL = '/models/carconcept.glb';
export const CONCEPT_MANIFEST_URL = '/models/carconcept.manifest.json';

export interface ConceptAsset {
  gltf: { scene: THREE.Group };
  manifest: ConceptManifest;
  /** Build a fresh rig (the parsed glTF is only read, so one load feeds any number of rigs). */
  build(variant: CarVariant): CarRig;
}

const cache = new Map<string, Promise<ConceptAsset>>();

/**
 * The detailed model, loaded on demand: GLTFLoader, the meshopt decoder and the rig builder are separate
 * async chunks, fetched only when a page asks for the concept model. One cached promise per URL; a failed
 * load is evicted so a later request can retry.
 */
export function loadConcept(url = CONCEPT_URL, manifestUrl = CONCEPT_MANIFEST_URL): Promise<ConceptAsset> {
  const hit = cache.get(url);
  if (hit) return hit;
  const p = (async (): Promise<ConceptAsset> => {
    const [{ GLTFLoader }, { MeshoptDecoder }, { buildGltfRig }, manifest] = await Promise.all([
      import('three/examples/jsm/loaders/GLTFLoader.js'),
      import('three/examples/jsm/libs/meshopt_decoder.module.js'),
      import('./gltfRig'),
      fetch(manifestUrl).then((r) => {
        if (!r.ok) throw new Error(`manifest ${r.status}`);
        return r.json() as Promise<ConceptManifest>;
      }),
    ]);
    const loader = new GLTFLoader();
    loader.setMeshoptDecoder(MeshoptDecoder);
    const gltf = (await loader.loadAsync(url)) as { scene: THREE.Group };
    return { gltf, manifest, build: (variant) => buildGltfRig(gltf, manifest, variant) };
  })();
  cache.set(url, p);
  p.catch(() => {
    if (cache.get(url) === p) cache.delete(url);
  });
  return p;
}
