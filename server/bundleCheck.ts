/**
 * Post-build secret scan (Node-only). Fails the build check when:
 *   - any file under the built client bundle (dist/, source maps included) mentions a database marker
 *     ('postgres', 'npg_' password prefix, 'neondb_owner' role), or
 *   - any VITE_-prefixed variable (process env or a .env* file) holds a URL with credentials:
 *     Vite inlines VITE_* values into the client bundle, so a secret there would ship to browsers.
 * Findings name the file / variable only; values are never printed.
 */
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';

export const FORBIDDEN_MARKERS: readonly { name: string; re: RegExp }[] = [
  { name: 'postgres', re: /postgres/i },
  { name: 'npg_', re: /npg_/ },
  { name: 'neondb_owner', re: /neondb_owner/i },
];

/** scheme://user:password@host — a URL carrying credentials. */
export const CREDENTIAL_URL_RE = /[a-z][a-z0-9+.-]*:\/\/[^\s/:@]+:[^\s/@]+@/i;

export interface Finding {
  where: string;
  marker: string;
}

function walk(dir: string, out: string[]) {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    const st = statSync(p);
    if (st.isDirectory()) walk(p, out);
    else if (st.isFile()) out.push(p);
  }
}

/** Scan every file under `dir` (binary files too, read as latin1) for the forbidden markers. */
export function scanBundleDir(dir: string): Finding[] {
  const files: string[] = [];
  walk(dir, files);
  const findings: Finding[] = [];
  for (const f of files) {
    const text = readFileSync(f).toString('latin1');
    for (const m of FORBIDDEN_MARKERS) if (m.re.test(text)) findings.push({ where: relative(dir, f).replace(/\\/g, '/'), marker: m.name });
  }
  return findings;
}

/** Minimal KEY=VALUE reader for .env files (comments and blank lines ignored, quotes stripped). */
export function parseEnvFile(text: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const line of text.split(/\r?\n/)) {
    const m = /^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)\s*$/.exec(line);
    if (!m) continue;
    out[m[1]!] = m[2]!.replace(/^(['"])(.*)\1$/, '$2');
  }
  return out;
}

/** VITE_* variables (from the given sources) whose value contains a credentialed URL or a marker. */
export function scanViteEnv(sources: readonly { name: string; env: Readonly<Record<string, string | undefined>> }[]): Finding[] {
  const findings: Finding[] = [];
  for (const { name, env } of sources) {
    for (const [k, v] of Object.entries(env)) {
      if (!k.startsWith('VITE_') || typeof v !== 'string') continue;
      if (CREDENTIAL_URL_RE.test(v)) findings.push({ where: `${name}:${k}`, marker: 'credential-url' });
      for (const m of FORBIDDEN_MARKERS) if (m.re.test(v)) findings.push({ where: `${name}:${k}`, marker: m.name });
    }
  }
  return findings;
}

/** The .env files Vite may load for any mode, read from `root`. */
export function readEnvFiles(root: string): { name: string; env: Record<string, string> }[] {
  const out: { name: string; env: Record<string, string> }[] = [];
  let names: string[] = [];
  try {
    names = readdirSync(root).filter((n) => /^\.env(\..+)?$/.test(n) && !n.endsWith('.example'));
  } catch {
    return out;
  }
  for (const n of names) {
    try {
      out.push({ name: n, env: parseEnvFile(readFileSync(join(root, n), 'utf8')) });
    } catch {
      // unreadable: nothing to check
    }
  }
  return out;
}
