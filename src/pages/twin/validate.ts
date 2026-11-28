/**
 * Tiny declarative validators for untrusted input (URL parameters, fault specs from the UI).
 *
 * They replace zod on the twin route (audit M5: zod alone was ~86 KB of the route chunk, zod/mini still
 * ~33 KB) while keeping its semantics for everything the twin validates: numbers must be finite and in
 * range (`coerce` reads strings with Number(), like z.coerce.number()), strings must match an anchored
 * pattern, enums are closed sets, and objects keep only their declared keys.
 * A validator returns the parsed value, or INVALID.
 */

export const INVALID: unique symbol = Symbol('invalid');
export type Validator<T> = (input: unknown) => T | typeof INVALID;

/** A string matching `re` (use anchored patterns). */
export const str =
  (re: RegExp): Validator<string> =>
  (v) =>
    typeof v === 'string' && re.test(v) ? v : INVALID;

/** A finite number in [min, max]; `int` requires an integer, `coerce` accepts numeric strings. */
export const num =
  (min: number, max: number, opts: { int?: boolean; coerce?: boolean } = {}): Validator<number> =>
  (v) => {
    const n = opts.coerce && typeof v === 'string' ? Number(v) : v;
    return typeof n === 'number' && Number.isFinite(n) && n >= min && n <= max && (!opts.int || Number.isInteger(n)) ? n : INVALID;
  };

/** One of a closed set of literals. */
export const oneOf =
  <const T extends readonly (string | number | boolean)[]>(values: T): Validator<T[number]> =>
  (v) =>
    (values as readonly unknown[]).includes(v) ? (v as T[number]) : INVALID;

/** Transform a valid value. */
export const map =
  <A, B>(base: Validator<A>, fn: (a: A) => B): Validator<B> =>
  (v) => {
    const a = base(v);
    return a === INVALID ? INVALID : fn(a);
  };

/** The first alternative that accepts the value. */
export const anyOf =
  <T>(...alts: Validator<T>[]): Validator<T> =>
  (v) => {
    for (const alt of alts) {
      const r = alt(v);
      if (r !== INVALID) return r;
    }
    return INVALID;
  };

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const isPlainObject = (v: unknown): v is Record<string, unknown> =>
  isObject(v) && (Object.getPrototypeOf(v) === Object.prototype || Object.getPrototypeOf(v) === null);

/** A plain record whose every key matches `key` and every value passes `value` (copied, never aliased). */
export const record =
  <T>(key: RegExp, value: Validator<T>): Validator<Record<string, T>> =>
  (v) => {
    if (!isPlainObject(v)) return INVALID;
    const out: Record<string, T> = {};
    for (const [k, x] of Object.entries(v)) {
      if (!key.test(k)) return INVALID;
      const r = value(x);
      if (r === INVALID) return INVALID;
      out[k] = r;
    }
    return out;
  };

/** Optional field: `undefined` passes through as absent. */
export const optional =
  <T>(base: Validator<T>): Validator<T | undefined> =>
  (v) =>
    v === undefined ? undefined : base(v);

type Shape = Record<string, Validator<unknown>>;
type Parsed<S extends Shape> = { [K in keyof S]: Exclude<ReturnType<S[K]>, typeof INVALID> };

/** An object with exactly the declared fields: unknown keys are dropped, absent optional fields omitted. */
export const object =
  <S extends Shape>(shape: S): Validator<Parsed<S>> =>
  (v) => {
    if (!isObject(v)) return INVALID;
    const out: Record<string, unknown> = {};
    for (const [k, check] of Object.entries(shape)) {
      const r = check(v[k]);
      if (r === INVALID) return INVALID;
      if (r !== undefined) out[k] = r;
    }
    return out as Parsed<S>;
  };
