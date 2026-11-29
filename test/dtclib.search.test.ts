import { describe, expect, it } from 'vitest';
import { ALL_DTCS, searchDtc } from '@/story/dtc';
import { closeMatches, groupBySubsystem, normaliseQuery, osaDistance, rankCodes, resolveEnter } from '@/pages/dtc/search';

const codes = (q: string): string[] => rankCodes(q).map((r) => r.entry.code);

describe('dtclib search', () => {
  it('normalises case, spacing, number-unit pairs and DC/DC', () => {
    expect(normaliseQuery(' P0A80 ').compact).toBe('p0a80');
    expect(normaliseQuery(' P0A80 ').tokens).toEqual(['p0a80']);
    expect(normaliseQuery('12V').tokens).toEqual(['12', 'v']);
    expect(normaliseQuery('12 v').tokens).toEqual(['12', 'v']);
    expect(normaliseQuery('DC/DC').tokens).toEqual(['dc', 'dc']);
    expect(normaliseQuery('p0a93').tokens).toEqual(['p0a93']);
  });

  it('puts an exact code first, in any case', () => {
    for (const d of ALL_DTCS) {
      for (const q of [d.code, d.code.toLowerCase()]) {
        const first = rankCodes(q)[0]!;
        expect(first.entry.code).toBe(d.code);
        expect(first.why).toBe('code');
      }
    }
  });

  it('ranks code prefixes first: P0A9', () => {
    const r = rankCodes('P0A9');
    expect(r.slice(0, 3).map((x) => x.entry.code)).toEqual(['P0A94', 'P0A95', 'P0A93']);
    expect(r.slice(0, 3).every((x) => x.why === 'code-prefix')).toBe(true);
    expect(r[0]!.match).toEqual({ field: 'code', start: 0, end: 4 });
  });

  it('finds a code by a fragment: a80', () => {
    const r = rankCodes('a80')[0]!;
    expect(r.entry.code).toBe('P0A80');
    expect(r.why).toBe('code-contains');
  });

  it('tolerates one typo in a code: P0A39', () => {
    const r = rankCodes('P0A39')[0]!;
    expect(r.entry.code).toBe('P0A93');
    expect(r.why).toBe('code-fuzzy');
  });

  it('finds words: contactor', () => {
    const r = rankCodes('contactor');
    expect(r.slice(0, 2).map((x) => x.entry.code)).toEqual(['P0AA1', 'P0AA4']);
    expect(r[0]!.score).toBe(r[1]!.score);
    const m = r[0]!.match!;
    expect(m.field).toBe('title');
    expect(r[0]!.entry.title.slice(m.start, m.end).toLowerCase()).toBe('contactor');
  });

  it('tolerates one typo in a word: contacter', () => {
    const c = codes('contacter');
    expect(c).toContain('P0AA1');
    expect(c).toContain('P0AA4');
  });

  it('matches units with or without a space', () => {
    const a = codes('12 V');
    const b = codes('12v');
    expect(a).toEqual(b);
    for (const c of ['P0A94', 'P0562', 'P0561', 'U0111', 'P0A95']) expect(a).toContain(c);
  });

  it('needs every word: coolant pump', () => {
    const c = codes('coolant pump');
    for (const x of ['P0A93', 'P0C73', 'P0A7E']) expect(c).toContain(x);
    expect(c).not.toContain('P0AA1');
  });

  it('finds location words: bonnet', () => {
    const c = codes('bonnet');
    expect(c).toContain('P0562');
    expect(c).toContain('P0561');
  });

  it('returns nothing for gibberish', () => {
    expect(rankCodes('zzzz')).toEqual([]);
  });

  it('lists every code for an empty query in searchDtc order', () => {
    const r = rankCodes('');
    expect(r.map((x) => x.entry.code)).toEqual(searchDtc('').map((d) => d.code));
    expect(r.every((x) => x.why === 'all')).toBe(true);
  });

  it('is deterministic', () => {
    expect(JSON.stringify(rankCodes('battery'))).toBe(JSON.stringify(rankCodes('battery')));
  });

  it('groups by subsystem in order of the best result', () => {
    const r = rankCodes('P0A9');
    const g = groupBySubsystem(r);
    expect(g[0]!.subsystem).toBe('dcdc');
    expect(g.reduce((n, x) => n + x.items.length, 0)).toBe(r.length);
    expect(new Set(g.map((x) => x.subsystem)).size).toBe(g.length);
  });

  it('suggests close codes', () => {
    expect(closeMatches('P0A99').map((d) => d.code)).toEqual(['P0A94', 'P0A95', 'P0A93']);
    expect(closeMatches('U0110')[0]!.code).toBe('U0111');
    expect(closeMatches('XYZ')).toEqual([]);
  });

  it('computes optimal string alignment distance', () => {
    expect(osaDistance('p0a39', 'p0a93')).toBe(1);
    expect(osaDistance('contacter', 'contactor')).toBe(1);
    expect(osaDistance('abc', 'abc')).toBe(0);
    expect(osaDistance('kitten', 'sitting')).toBe(3);
  });

  it('resolves Enter', () => {
    expect(resolveEnter('p0a93')).toEqual({ kind: 'open', code: 'P0A93' });
    expect(resolveEnter('contactor')).toEqual({ kind: 'open', code: 'P0AA1' });
    expect(resolveEnter('P0B99')).toEqual({ kind: 'unknown', code: 'P0B99' });
    expect(resolveEnter('zzzz')).toEqual({ kind: 'none' });
    expect(resolveEnter('  ')).toEqual({ kind: 'none' });
  });
});
