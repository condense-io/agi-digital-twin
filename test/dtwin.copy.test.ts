/** Guards for the digital-twin files: text wraps (no truncation), tokens only, brand-neutral source copy. */
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { BRAND_DENYLIST } from '@/story/engine/validate';

const ROOT = join(__dirname, '..');
const OWNED = ['src/features/digital-twin', 'src/three/twin/effects', 'src/three/twin/effects.ts', 'src/three/twin/cluster.ts', 'src/pages/twin/story/StageOverlay.tsx'];

function files(path: string): string[] {
  if (statSync(path).isDirectory()) return readdirSync(path).flatMap((f) => files(join(path, f)));
  return /\.(tsx?|css)$/.test(path) ? [path] : [];
}
/** Source without comments (prose may mention banned words; only code counts). */
const code = (src: string) => src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:'"`])\/\/.*$/gm, '$1');

const all = OWNED.flatMap((p) => files(join(ROOT, p)));

describe('dtwin owned files', () => {
  it('exist', () => {
    expect(all.length).toBeGreaterThanOrEqual(20);
  });

  for (const f of all) {
    const rel = f.slice(ROOT.length + 1).replace(/\\/g, '/');
    it(`${rel}: wraps text, uses tokens and stays brand-neutral`, () => {
      const src = code(readFileSync(f, 'utf8'));
      expect(src).not.toMatch(/(?<![\w-])(truncate|text-ellipsis|line-clamp-[\w[\]]+)(?![\w-])/);
      expect(src).not.toMatch(/text-overflow\s*:|(?<![\w-])ellipsis(?![\w-])/);
      expect(src).not.toMatch(/text-\[\d/);
      expect(BRAND_DENYLIST.test(src)).toBe(false);
      if (/\.(tsx|css)$/.test(f)) expect(src, 'raw hex colour').not.toMatch(/#[0-9a-fA-F]{3,8}\b/);
    });
  }
});
