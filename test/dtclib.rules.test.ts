import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const ROOT = 'src/pages/dtc';

/** Class names / CSS that cut text off instead of wrapping it (the patterns of test/textWrap.test.ts). */
const BANNED: { what: string; re: RegExp }[] = [
  { what: 'Tailwind truncate', re: /(?<![\w-])truncate(?![\w-])/ },
  { what: 'Tailwind text-ellipsis', re: /(?<![\w-])text-ellipsis(?![\w-])/ },
  { what: 'Tailwind text-clip', re: /(?<![\w-])text-clip(?![\w-])/ },
  { what: 'Tailwind overflow-ellipsis', re: /(?<![\w-])overflow-ellipsis(?![\w-])/ },
  { what: 'Tailwind line-clamp', re: /(?<![\w-])line-clamp-[\w[\]]+/ },
  { what: 'CSS text-overflow', re: /text-overflow\s*:/ },
  { what: 'CSS line-clamp', re: /(?:-webkit-)?line-clamp\s*:/ },
  { what: 'CSS ellipsis', re: /(?<![\w-])ellipsis(?![\w-])/ },
];

function files(path: string): string[] {
  if (statSync(path).isDirectory()) return readdirSync(path).flatMap((f) => files(join(path, f)));
  return /\.(tsx?|css)$/.test(path) ? [path] : [];
}

/** Source without comments (prose may say "never truncated"; only code counts). */
function code(src: string): string {
  return src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:'"`])\/\/.*$/gm, '$1');
}
const read = (f: string): string => code(readFileSync(f, 'utf8'));
const norm = (f: string): string => f.replace(/\\/g, '/');
const all = files(ROOT);

describe('dtclib source rules', () => {
  it('finds the page files', () => {
    expect(all.length).toBeGreaterThan(30);
  });

  it('never truncates text', () => {
    for (const f of all) {
      const src = read(f);
      for (const b of BANNED) expect(b.re.test(src), `${f}: ${b.what}`).toBe(false);
    }
  });

  it('uses tokens, not raw values', () => {
    const res = [/text-\[/, /\[\d+(?:\.\d+)?px\]/, /(?<![\w&])#[0-9a-fA-F]{3}(?:[0-9a-fA-F]{3})?(?![\w-])/];
    for (const f of all) {
      const src = read(f);
      for (const re of res) expect(re.test(src), `${f}: ${re}`).toBe(false);
    }
  });

  it('keeps pure modules pure', () => {
    const pure = all.filter((f) => {
      const n = norm(f);
      return /\/(vocab|url|search|storyLinks|partView)\.ts$/.test(n) || /\/sims\/(types|math|rules|registry)\.ts$/.test(n) || /\/sims\/models\/[^/]+\.ts$/.test(n);
    });
    expect(pure.length).toBeGreaterThanOrEqual(18);
    for (const f of pure) {
      const src = read(f);
      expect(/from '(react|react-dom|three|lucide-react|@react-three\/[^']+)'/.test(src), `${f}: UI import`).toBe(false);
      expect(/\b(window|document|requestAnimationFrame|localStorage)\b/.test(src), `${f}: DOM global`).toBe(false);
      expect(/Math\.random|Date\.now|new Date\(/.test(src), `${f}: nondeterminism`).toBe(false);
    }
  });

  it('loads three.js only in the lazy part folder', () => {
    const heavy = ["'three'", "'@react-three/fiber'", "'@react-three/drei'", "'@/three/car'", "'@/three/car/partAnchor'", "'@/three/twin/effects'", "'@/three/env/Studio'"];
    for (const f of all) {
      if (norm(f).includes('src/pages/dtc/part/')) continue;
      const lines = read(f).split('\n');
      for (const line of lines) {
        if (!/^\s*(import|export)\b/.test(line) || /^\s*(import|export)\s+type\b/.test(line)) continue;
        const m = /from\s+('[^']+')/.exec(line);
        if (m) expect(heavy.includes(m[1]!), `${f}: ${line.trim()}`).toBe(false);
      }
    }
  });

  it('extra codes import only contracts types', () => {
    const src = readFileSync('src/story/dtc/extra.ts', 'utf8');
    const imports = src.split('\n').filter((l) => /^\s*import\b/.test(l));
    expect(imports).toEqual(["import type { DtcEntry } from '../contracts';"]);
  });
});
