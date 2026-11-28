/**
 * Post-build secret scan. `pnpm build` and `pnpm check:bundle` run this file after `vite build`; there a
 * missing dist/ is a failure. Under a plain `pnpm test` the dist/ scan is skipped when nothing is built.
 */
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { existsSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { parseEnvFile, readEnvFiles, scanBundleDir, scanViteEnv } from '../server/bundleCheck';

const ROOT = join(__dirname, '..');
const DIST = join(ROOT, 'dist');
const REQUIRED = ['build', 'check:bundle'].includes(process.env.npm_lifecycle_event ?? '');

describe('bundle secret scanner', () => {
  it('detects database markers anywhere in a build output (source maps included)', () => {
    const dir = mkdtempSync(join(tmpdir(), 'qt-scan-'));
    try {
      mkdirSync(join(dir, 'assets'));
      writeFileSync(join(dir, 'assets', 'ok.js'), 'export const a = "fleet";');
      writeFileSync(join(dir, 'assets', 'leak.js.map'), '{"sourcesContent":["const u = \\"postgresql://x\\""]}');
      writeFileSync(join(dir, 'assets', 'pw.js'), 'var p="npg_abc123"');
      writeFileSync(join(dir, 'index.html'), '<!-- neondb_owner -->');
      const found = scanBundleDir(dir).map((f) => `${f.where}:${f.marker}`).sort();
      expect(found).toEqual(['assets/leak.js.map:postgres', 'assets/pw.js:npg_', 'index.html:neondb_owner']);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('flags VITE_ variables carrying credentialed URLs, ignores server-only ones', () => {
    const env = parseEnvFile(
      ['# comment', 'DATABASE_URL=postgresql://u:p@host/db', 'VITE_API=https://api.example.invalid', "VITE_DB='postgres://user:pw@h/db'", 'export VITE_X=ftp://a:b@c'].join('\n'),
    );
    expect(env.VITE_DB).toBe('postgres://user:pw@h/db');
    const found = scanViteEnv([{ name: 'test', env }]).map((f) => `${f.where}:${f.marker}`);
    expect(found).toEqual(['test:VITE_DB:credential-url', 'test:VITE_DB:postgres', 'test:VITE_X:credential-url']);
    expect(found.join()).not.toContain('DATABASE_URL');
  });

  it('no VITE_ variable in the environment or the .env files holds a credentialed URL', () => {
    const sources = [{ name: 'process.env', env: process.env }, ...readEnvFiles(ROOT)];
    expect(scanViteEnv(sources)).toEqual([]);
  });

  it.skipIf(!REQUIRED && !existsSync(DIST))('the built client bundle (dist/) contains no database markers', () => {
    expect(existsSync(DIST)).toBe(true);
    expect(scanBundleDir(DIST)).toEqual([]);
  });
});
