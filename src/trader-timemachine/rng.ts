/** CPython 3 `random.Random` MT19937, seed version 2. Same draws as the reference. */

const N = 624;
const M = 397;
const MATRIX_A = 0x9908b0df;
const UPPER_MASK = 0x80000000;
const LOWER_MASK = 0x7fffffff;

export class PythonRandom {
  private readonly mt = new Uint32Array(N);
  private index = N;

  constructor(seed: number) {
    this.seed(seed);
  }

  seed(seed: number): void {
    const key = seedKey(seed);
    this.initByArray(key);
  }

  randint(low: number, high: number): number {
    return low + this.randbelow(high - low + 1);
  }

  choice<T>(items: readonly T[]): T {
    const item = items[this.randbelow(items.length)];
    if (item === undefined) throw new Error("choice from empty pool");
    return item;
  }

  randbelow(n: number): number {
    if (n <= 0) throw new Error("randbelow needs n > 0");
    const k = 32 - Math.clz32(n);
    let r = this.getrandbits(k);
    while (r >= n) r = this.getrandbits(k);
    return r;
  }

  getrandbits(k: number): number {
    if (k <= 0) return 0;
    if (k <= 32) return this.genrandInt32() >>> (32 - k);
    throw new Error("getrandbits above 32 is unused by the time machine");
  }

  private initGenrand(seed: number): void {
    this.mt[0] = seed >>> 0;
    for (let i = 1; i < N; i += 1) {
      const prev = this.mt[i - 1] ?? 0;
      this.mt[i] = (Math.imul(1812433253, prev ^ (prev >>> 30)) + i) >>> 0;
    }
    this.index = N;
  }

  private initByArray(key: readonly number[]): void {
    this.initGenrand(19650218);
    let i = 1;
    let j = 0;
    let k = Math.max(N, key.length);
    for (; k > 0; k -= 1) {
      const prev = this.mt[i - 1] ?? 0;
      const cur = this.mt[i] ?? 0;
      this.mt[i] = ((cur ^ Math.imul(prev ^ (prev >>> 30), 1664525)) + (key[j] ?? 0) + j) >>> 0;
      i += 1;
      j += 1;
      if (i >= N) {
        this.mt[0] = this.mt[N - 1] ?? 0;
        i = 1;
      }
      if (j >= key.length) j = 0;
    }
    for (k = N - 1; k > 0; k -= 1) {
      const prev = this.mt[i - 1] ?? 0;
      const cur = this.mt[i] ?? 0;
      this.mt[i] = ((cur ^ Math.imul(prev ^ (prev >>> 30), 1566083941)) - i) >>> 0;
      i += 1;
      if (i >= N) {
        this.mt[0] = this.mt[N - 1] ?? 0;
        i = 1;
      }
    }
    this.mt[0] = 0x80000000;
    this.index = N;
  }

  private genrandInt32(): number {
    if (this.index >= N) this.twist();
    let y = this.mt[this.index] ?? 0;
    this.index += 1;
    y ^= y >>> 11;
    y ^= (y << 7) & 0x9d2c5680;
    y ^= (y << 15) & 0xefc60000;
    y ^= y >>> 18;
    return y >>> 0;
  }

  private twist(): void {
    for (let kk = 0; kk < N - M; kk += 1) {
      const y = ((this.mt[kk] ?? 0) & UPPER_MASK) | ((this.mt[kk + 1] ?? 0) & LOWER_MASK);
      this.mt[kk] = ((this.mt[kk + M] ?? 0) ^ (y >>> 1) ^ ((y & 1) === 0 ? 0 : MATRIX_A)) >>> 0;
    }
    for (let kk = N - M; kk < N - 1; kk += 1) {
      const y = ((this.mt[kk] ?? 0) & UPPER_MASK) | ((this.mt[kk + 1] ?? 0) & LOWER_MASK);
      this.mt[kk] = ((this.mt[kk + (M - N)] ?? 0) ^ (y >>> 1) ^ ((y & 1) === 0 ? 0 : MATRIX_A)) >>> 0;
    }
    const y = ((this.mt[N - 1] ?? 0) & UPPER_MASK) | ((this.mt[0] ?? 0) & LOWER_MASK);
    this.mt[N - 1] = ((this.mt[M - 1] ?? 0) ^ (y >>> 1) ^ ((y & 1) === 0 ? 0 : MATRIX_A)) >>> 0;
    this.index = 0;
  }
}

function seedKey(seed: number): number[] {
  let n = Math.abs(Math.trunc(seed));
  if (n === 0) return [0];
  const key: number[] = [];
  while (n > 0) {
    key.push(n & 0xffffffff);
    n = Math.floor(n / 0x1_0000_0000);
  }
  return key;
}
