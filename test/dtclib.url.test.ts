import { describe, expect, it } from 'vitest';
import { ALL_DTCS, dtcInfo } from '@/story/dtc';
import { codeSearch, DEFAULT_CODE, parseCodeParam, selectionFor } from '@/pages/dtc/url';

describe('dtclib deep links', () => {
  it('reads a missing code as none', () => {
    expect(parseCodeParam(undefined)).toEqual({ kind: 'none' });
    expect(parseCodeParam('')).toEqual({ kind: 'none' });
  });

  it('upper-cases known codes', () => {
    expect(parseCodeParam('p0a80')).toEqual({ kind: 'known', code: 'P0A80' });
  });

  it('flags well-formed codes that are not in the library', () => {
    expect(parseCodeParam('P0A99')).toEqual({ kind: 'unknown', code: 'P0A99', wellFormed: true });
  });

  it('flags strings that are not trouble codes', () => {
    for (const s of ['XYZ', 'P0A9', 'P4A80']) {
      const p = parseCodeParam(s);
      expect(p.kind).toBe('unknown');
      expect(p.kind === 'unknown' && p.wellFormed).toBe(false);
    }
  });

  it('round-trips every code', () => {
    for (const d of ALL_DTCS) {
      expect(codeSearch(d.code)).toEqual({ code: d.code });
      expect(parseCodeParam(codeSearch(d.code).code)).toEqual({ kind: 'known', code: d.code });
    }
  });

  it('falls back to the default only without a code', () => {
    expect(selectionFor({ kind: 'none' })).toBe('P0A80');
    expect(selectionFor({ kind: 'unknown', code: 'P0A99', wellFormed: true })).toBeNull();
    expect(selectionFor({ kind: 'known', code: 'P0AA1' })).toBe('P0AA1');
    expect(dtcInfo(DEFAULT_CODE)).not.toBeNull();
  });
});
