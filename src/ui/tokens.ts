/**
 * Mirror of the colour tokens in src/styles/index.css (`@theme static`, docs/UI_SYSTEM_SPEC.md §3.1), for
 * three.js materials, canvas drawing and inline SVG. Hex values are upper-case; alpha roles are CSS rgb().
 * `textLo` is deprecated for text under 24 px (use `textDim`); it stays until every page is migrated.
 */
export const TOKENS = {
  // surfaces
  void: '#03060D',
  base: '#071021',
  surface1: '#0B1830',
  surface2: '#10203D',
  surface3: '#172B4F',
  surfaceOverlay: 'rgb(7 16 33 / 0.96)',
  surfaceGlass: 'rgb(11 24 48 / 0.72)',
  // lines
  lineSubtle: '#1A2B48',
  lineStrong: '#2A4269',
  lineControl: '#56719E',
  // text
  textHi: '#E8EEF8',
  textMid: '#A7B6CF',
  textDim: '#8394B1',
  /** Deprecated for text under 24 px: use `textDim`. */
  textLo: '#6E809E',
  textDisabled: '#5D6B85',
  onAccent: '#03060D',
  // interaction
  accent: '#5AA9FF',
  accentHover: '#7DBCFF',
  accentPressed: '#4A94E8',
  accentSubtle: 'rgb(90 169 255 / 0.12)',
  accentLine: 'rgb(90 169 255 / 0.45)',
  // semantics (reserved: a colour that means something is never decoration)
  twin: '#3FD8E0',
  measured: '#E8EEF8',
  model: '#8C9BBF',
  seriesA: '#338CED',
  seriesB: '#EA7A2E',
  seriesC: '#E0559E',
  state: {
    NORMAL: '#3FBF7F',
    PENDING: '#F2B33D',
    ALARM: '#EF5350',
    STALE: '#A98BD6',
    NO_DATA: '#5D6B85',
  },
  /** State tints (10 % alpha) for alarm rows and chips; borders use 55 % alpha. */
  stateSubtle: {
    NORMAL: 'rgb(63 191 127 / 0.1)',
    PENDING: 'rgb(242 179 61 / 0.1)',
    ALARM: 'rgb(239 83 80 / 0.1)',
    STALE: 'rgb(169 139 214 / 0.1)',
  },
} as const;
