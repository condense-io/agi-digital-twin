import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

/** UI sources of the notification feature: the event log, the notification tray and the notification detail panel. */
const OWNED = ['src/pages/twin/story/EventLog.tsx', 'src/pages/twin/story/NotificationTray.tsx', 'src/pages/twin/story/log', 'src/features/notification/ui'];

function files(path: string): string[] {
  if (statSync(path).isDirectory()) return readdirSync(path).flatMap((f) => files(join(path, f)));
  return /\.(tsx?|css)$/.test(path) ? [path] : [];
}

/** Source without comments (prose may say "never truncated"; only code counts). */
function code(src: string): string {
  return src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:'"`])\/\/.*$/gm, '$1');
}

const sources = OWNED.flatMap(files).map((p) => ({ path: p, src: code(readFileSync(p, 'utf8')) }));

const BANNED: RegExp[] = [
  /(?<![\w-])truncate(?![\w-])/,
  /(?<![\w-])text-ellipsis(?![\w-])/,
  /(?<![\w-])text-clip(?![\w-])/,
  /(?<![\w-])overflow-ellipsis(?![\w-])/,
  /(?<![\w-])line-clamp-[\w[\]]+/,
  /text-overflow\s*:/,
  /(?:-webkit-)?line-clamp\s*:/,
  /(?<![\w-])ellipsis(?![\w-])/,
  /(?<![\w-])whitespace-nowrap(?![\w-])/,
  /TruncateText/,
];

describe('notification UI sources', () => {
  it('covers the owned files', () => {
    expect(sources.length).toBeGreaterThan(15);
  });

  it('owned UI sources never truncate text', () => {
    for (const { path, src } of sources) for (const re of BANNED) expect(re.test(src), `${path} matches ${re}`).toBe(false);
  });

  it('owned UI sources use tokens: no hex colours or px literals', () => {
    for (const { path, src } of sources) {
      expect(/#[0-9a-fA-F]{3,8}\b/.test(src), `${path} has a hex colour`).toBe(false);
      expect(/\d(?:\.\d+)?px\b/.test(src), `${path} has a px literal`).toBe(false);
    }
  });

  it('owned UI sources never import the deprecated primitives', () => {
    for (const { path, src } of sources) {
      expect(/@\/ui\/primitives\/Tabs/.test(src), path).toBe(false);
      expect(/@\/ui\/primitives\/SegmentedControl/.test(src), path).toBe(false);
      for (const m of src.matchAll(/import\s*\{([^}]*)\}\s*from\s*'@\/ui\/primitives'/g)) {
        const names = (m[1] ?? '').split(',').map((n) => n.trim().replace(/^type\s+/, ''));
        expect(names.includes('Tabs') || names.includes('SegmentedControl'), path).toBe(false);
      }
    }
  });

  it('EventLog keeps its frozen export, section id and title', () => {
    const src = readFileSync('src/pages/twin/story/EventLog.tsx', 'utf8');
    expect(src).toContain('export function EventLog(');
    expect(src).toContain('STORY_SECTIONS.events');
    expect(src).toContain('title="Event log"');
  });

  it('NotificationTray keeps a prop-less export', () => {
    expect(readFileSync('src/pages/twin/story/NotificationTray.tsx', 'utf8')).toContain('export function NotificationTray()');
  });
});
