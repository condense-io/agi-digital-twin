import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * User requirement: issue, alarm, diagnosis, event and fault text WRAPS — it is never ellipsised or clamped.
 * Where a slot is genuinely too small, the full text is reachable on hover, focus or tap (TextReveal) and in the
 * expanded panel. This guard fails if any component that renders such text uses a truncating utility or rule.
 */
const ISSUE_TEXT_SOURCES = [
  'src/pages/twin/panels/Inspector.tsx', // alarms, channel diagnosis, event log
  'src/pages/twin/panels/LeftRail.tsx', // fault list, channel-health names, scenario text
  'src/pages/twin/panels/Transport.tsx', // timeline event labels
  'src/pages/twin/hud/LampPopover.tsx', // lamp explanations and their channels
  'src/pages/twin/hud/LampStrip.tsx',
  'src/pages/twin/hud/TelemetryStrip.tsx', // road ahead, health counts
  'src/pages/twin/hud/ViewControls.tsx',
  'src/pages/twin/Viewport.tsx', // the live-feed notice
  'src/pages/twin/live.tsx',
  'src/pages/twin/twin.css',
  'src/pages/fleet', // every fleet component: diagnostics, events, data notes, the drawer, the map
  'src/ui/panels', // the panel system itself (rails, sheets, popovers, TextReveal)
];

/** Class names / CSS that cut text off instead of wrapping it. */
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
  return /\.(tsx?|css)$/.test(path) && !/\.test\.ts$/.test(path) ? [path] : [];
}

/** Source without comments (prose may say "never truncated"; only code counts). */
function code(src: string): string {
  return src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:'"`])\/\/.*$/gm, '$1');
}

describe('issue text is never truncated (wraps; full text on hover / focus / tap)', () => {
  const all = ISSUE_TEXT_SOURCES.flatMap(files);

  it('covers the components that render issue text', () => {
    expect(all.length).toBeGreaterThan(15);
    for (const must of ['Inspector.tsx', 'LampPopover.tsx', 'DiagnosticsList.tsx', 'EventsPanel.tsx', 'VehicleDrawer.tsx', 'Tip.tsx']) expect(all.some((f) => f.endsWith(must)), must).toBe(true);
  });

  for (const f of ISSUE_TEXT_SOURCES.flatMap(files)) {
    it(f.replace(/\\/g, '/'), () => {
      const src = code(readFileSync(f, 'utf8'));
      for (const b of BANNED) {
        const m = b.re.exec(src);
        expect(m, `${f}: ${b.what} ("${m ? src.slice(Math.max(0, m.index - 40), m.index + 30).replace(/\s+/g, ' ') : ''}")`).toBeNull();
      }
    });
  }

  it('the comment stripper keeps code and drops prose', () => {
    expect(code("const a = 'x'; // never truncate\n/* text-overflow: ellipsis */ b")).not.toMatch(/truncate|ellipsis/);
    expect(code("className='truncate' // ok")).toMatch(/truncate/);
    expect(code('href="https://example.com/a"')).toContain('https://example.com/a');
  });
});
