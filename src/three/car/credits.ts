/**
 * Third-party model credit (CC BY 4.0). Mirrors the `attribution` field of
 * public/models/carconcept.manifest.json (a test keeps the two in sync). Plain data: no three.js here,
 * so pages can import it without pulling the 3D stack.
 */
export const CONCEPT_CREDIT = {
  attribution:
    '"Car Concept" by Eric Chadwick, (c) 2024 Darmstadt Graphics Group GmbH, licensed CC BY 4.0 (https://creativecommons.org/licenses/by/4.0/), from the Khronos glTF-Sample-Assets repository; based on "FREE Concept Car 004" (CC0) by Unity Fan. Modified by the AGI team: logos removed, licence plate replaced, wheels and steering wheel set straight, hierarchy restructured, lamps split left/right, compressed.',
  title: 'Car Concept',
  author: 'Eric Chadwick',
  holder: '© 2024 Darmstadt Graphics Group GmbH',
  license: 'CC BY 4.0',
  licenseUrl: 'https://creativecommons.org/licenses/by/4.0/',
  source: 'Khronos glTF-Sample-Assets',
  sourceUrl: 'https://github.com/KhronosGroup/glTF-Sample-Assets/tree/main/Models/CarConcept',
  basedOn: '“FREE Concept Car 004” (CC0) by Unity Fan',
  changes:
    'Modified by the AGI team: logos removed, licence plate replaced, wheels and steering wheel set straight, hierarchy restructured, lamps split left/right, compressed.',
} as const;
