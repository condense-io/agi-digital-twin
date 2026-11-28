/**
 * Deterministic random numbers for the twin core.
 * One `sfc32` generator per *named stream*, seeded by `cyrb128(seed + ':' + name)`, so adding a
 * sensor (a new stream) never shifts any other stream. No Math.random / Date.now in src/core.
 */

/** cyrb128 string hash (bryc) → four 32-bit seeds. */
export function cyrb128(str: string): [number, number, number, number] {
  let h1 = 1779033703;
  let h2 = 3144134277;
  let h3 = 1013904242;
  let h4 = 2773480762;
  for (let i = 0; i < str.length; i++) {
    const k = str.charCodeAt(i);
    h1 = h2 ^ Math.imul(h1 ^ k, 597399067);
    h2 = h3 ^ Math.imul(h2 ^ k, 2869860233);
    h3 = h4 ^ Math.imul(h3 ^ k, 951274213);
    h4 = h1 ^ Math.imul(h4 ^ k, 2716044179);
  }
  h1 = Math.imul(h3 ^ (h1 >>> 18), 597399067);
  h2 = Math.imul(h4 ^ (h2 >>> 22), 2869860233);
  h3 = Math.imul(h1 ^ (h3 >>> 17), 951274213);
  h4 = Math.imul(h2 ^ (h4 >>> 19), 2716044179);
  h1 ^= h2 ^ h3 ^ h4;
  h2 ^= h1;
  h3 ^= h1;
  h4 ^= h1;
  return [h1 >>> 0, h2 >>> 0, h3 >>> 0, h4 >>> 0];
}

/** Small Fast Counter PRNG (PractRand-tested), returns floats in [0, 1). */
export function sfc32(a: number, b: number, c: number, d: number): () => number {
  return () => {
    a |= 0;
    b |= 0;
    c |= 0;
    d |= 0;
    const t = (((a + b) | 0) + d) | 0;
    d = (d + 1) | 0;
    a = b ^ (b >>> 9);
    b = (c + (c << 3)) | 0;
    c = (c << 21) | (c >>> 11);
    c = (c + t) | 0;
    return (t >>> 0) / 4294967296;
  };
}

/** A named, seeded random stream. */
export class Rng {
  private readonly gen: () => number;
  private spare: number | null = null;

  constructor(key: string) {
    const [a, b, c, d] = cyrb128(key);
    this.gen = sfc32(a, b, c, d);
    for (let i = 0; i < 15; i++) this.gen(); // warm-up: decorrelate similar keys
  }

  /** Uniform in [0, 1). */
  next(): number {
    return this.gen();
  }

  uniform(lo: number, hi: number): number {
    return lo + (hi - lo) * this.gen();
  }

  /** Integer in [lo, hi] inclusive. */
  int(lo: number, hi: number): number {
    return lo + Math.floor(this.gen() * (hi - lo + 1));
  }

  /** Standard normal (Box–Muller, cached pair). */
  normal(): number {
    if (this.spare !== null) {
      const s = this.spare;
      this.spare = null;
      return s;
    }
    let u = this.gen();
    while (u <= 1e-12) u = this.gen();
    const v = this.gen();
    const r = Math.sqrt(-2 * Math.log(u));
    this.spare = r * Math.sin(2 * Math.PI * v);
    return r * Math.cos(2 * Math.PI * v);
  }

  gauss(mean: number, sigma: number): number {
    return mean + sigma * this.normal();
  }

  /** Exponential with the given mean. */
  exp(mean: number): number {
    let u = this.gen();
    while (u <= 1e-12) u = this.gen();
    return -mean * Math.log(u);
  }

  pick<T>(items: readonly T[]): T {
    const item = items[Math.floor(this.gen() * items.length)];
    if (item === undefined) throw new Error('Rng.pick on an empty list');
    return item;
  }
}

/** The stream `name` for a scenario seed. */
export function rngStream(seed: number | string, name: string): Rng {
  return new Rng(`${seed}:${name}`);
}
