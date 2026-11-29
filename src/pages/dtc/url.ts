/** Deep-link parsing for /dtc?code=<code>. */
import { DTC_PATTERN, dtcInfo, normaliseDtc } from '@/story/dtc';

export const DEFAULT_CODE = 'P0A80';
export type CodeParam = { kind: 'none' } | { kind: 'known'; code: string } | { kind: 'unknown'; code: string; wellFormed: boolean };

export function parseCodeParam(raw: string | undefined): CodeParam {
  if (raw === undefined) return { kind: 'none' };
  const code = normaliseDtc(raw);
  if (!code) return { kind: 'none' };
  if (dtcInfo(code)) return { kind: 'known', code };
  return { kind: 'unknown', code, wellFormed: DTC_PATTERN.test(code) };
}

export const codeSearch = (code: string): { code: string } => ({ code: normaliseDtc(code) });

/** The code to show: the default when no code is given, null when the code is unknown. */
export function selectionFor(p: CodeParam): string | null {
  return p.kind === 'none' ? DEFAULT_CODE : p.kind === 'known' ? p.code : null;
}
