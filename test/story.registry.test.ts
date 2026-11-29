/**
 * Guardrails for every registered story (every category's scenarios are checked here automatically):
 * registry shape, stable flagship ids, validity and determinism for several seeds, and the import rules that
 * keep scenario files DOM-free and free of import cycles.
 */
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { CATEGORY_IDS } from '@/story/contracts';
import { compileStory } from '@/story/engine/compose';
import { validateStory } from '@/story/engine/validate';
import { CATEGORY_MODULES, DEFAULT_STORY_ID, STORIES, STORY_INFOS } from '@/story/registry';

/** Flagship ids are fixed: URLs, the launcher and briefs refer to them. */
const FLAGSHIPS = {
  rca: 'rca.bms-thermal',
  ecosystem: 'ecosystem.grid-offline',
  'digital-twin': 'digital-twin.drive-cycle',
  security: 'security.can-malware',
  ota: 'ota.staged-rollout',
  notification: 'notification.remote-diagnostics',
} as const;

const SEEDS = [1, 7, 42];

describe('story registry', () => {
  it('holds the six category modules in order, each with its flagship first', () => {
    expect(CATEGORY_MODULES.map((m) => m.id)).toEqual(CATEGORY_IDS);
    for (const m of CATEGORY_MODULES) {
      expect(m.scenarios.length, m.id).toBeGreaterThan(0);
      expect(m.scenarios[0]!.id, m.id).toBe(FLAGSHIPS[m.id]);
      for (const s of m.scenarios) expect(s.category, s.id).toBe(m.id);
    }
    expect(STORIES[0]!.id).toBe(DEFAULT_STORY_ID);
    expect(STORY_INFOS.map((s) => s.id)).toEqual(STORIES.map((s) => s.id));
  });

  it('has unique story ids', () => {
    const ids = STORIES.map((s) => s.id);
    expect(new Set(ids).size).toBe(ids.length);
  });

  for (const def of STORIES) {
    it(`${def.id}: valid for seeds ${SEEDS.join(', ')} and deterministic`, () => {
      for (const seed of SEEDS) expect(validateStory(def, seed), `${def.id} seed ${seed}`).toEqual([]);
      expect(JSON.stringify(compileStory(def, 7))).toBe(JSON.stringify(compileStory(def, 7)));
    });
  }
});

/** Every .ts file under a folder, recursively. */
function files(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const p = join(dir, name);
    return statSync(p).isDirectory() ? files(p) : /\.tsx?$/.test(name) ? [p] : [];
  });
}

describe('feature scenario files', () => {
  const root = join(__dirname, '..', 'src', 'features');
  for (const cat of CATEGORY_IDS) {
    it(`${cat}: scenario files import neither the story barrel, the registry, React, three.js nor UI code`, () => {
      const dataFiles = files(join(root, cat)).filter((f) => !/[\\/]ui[\\/]/.test(f));
      expect(dataFiles.length).toBeGreaterThan(0);
      for (const f of dataFiles) {
        const src = readFileSync(f, 'utf8');
        expect(src, f).not.toMatch(/from '@\/story'/);
        expect(src, f).not.toMatch(/from '@\/story\/(registry|storySim|scenes|index)'/);
        expect(src, f).not.toMatch(/from '(react|react-dom|three|@react-three\/[^']+)'/);
        expect(src, f).not.toMatch(/from '@\/(pages|ui|three|app|data|sim)\//);
        expect(src, f).not.toMatch(/Math\.random|Date\.now|new Date\(/);
      }
    });
  }
});
