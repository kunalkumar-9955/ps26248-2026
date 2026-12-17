/**
 * Mulberry32 — deterministic seeded PRNG.
 * Same seed always produces the same sequence.
 * Pure function, no side effects, no browser dependencies.
 */
export class SeededRNG {
  private state: number;
  private readonly initialSeed: number;
  private callCount = 0;

  constructor(seed: number | string) {
    const numericSeed = typeof seed === 'string' ? SeededRNG.hashString(seed) : seed;
    this.state = numericSeed >>> 0; // force uint32
    this.initialSeed = this.state;
  }

  /** Hash a string to a uint32 using djb2. */
  static hashString(s: string): number {
    let h = 5381;
    for (let i = 0; i < s.length; i++) {
      // eslint-disable-next-line @typescript-eslint/no-non-null-assertion
      h = (((h << 5) + h) ^ s.charCodeAt(i)) >>> 0;
    }
    return h;
  }

  /** Returns float in [0, 1) — Mulberry32 algorithm */
  next(): number {
    this.callCount++;
    let t = (this.state + 0x6d2b79f5) >>> 0;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    this.state = ((t ^ (t >>> 14)) >>> 0);
    return (this.state >>> 0) / 4294967296;
  }

  /** Returns int in [min, max] inclusive */
  nextInt(min: number, max: number): number {
    return Math.floor(this.next() * (max - min + 1)) + min;
  }

  /** Returns float in [min, max) */
  nextFloat(min: number, max: number): number {
    return this.next() * (max - min) + min;
  }

  /** Returns true with probability p */
  nextBool(p = 0.5): boolean {
    return this.next() < p;
  }

  /** Pick a random element from an array */
  pick<T>(arr: T[]): T {
    if (arr.length === 0) throw new Error('Cannot pick from empty array');
    // eslint-disable-next-line @typescript-eslint/no-non-null-assertion
    return arr[this.nextInt(0, arr.length - 1)]!;
  }

  /** Shuffle array in-place using Fisher-Yates */
  shuffle<T>(arr: T[]): T[] {
    const result = [...arr];
    for (let i = result.length - 1; i > 0; i--) {
      const j = this.nextInt(0, i);
      const tmp = result[i]!;
      result[i] = result[j]!;
      result[j] = tmp;
    }
    return result;
  }

  /** Log-normal sample using Box-Muller transform */
  nextLogNormal(mean: number, sigma: number): number {
    const u1 = this.next();
    const u2 = this.next();
    const z = Math.sqrt(-2 * Math.log(u1 + 1e-10)) * Math.cos(2 * Math.PI * u2);
    return Math.exp(mean + sigma * z);
  }

  /** Snapshot state for reproduction */
  getState(): { seed: number; callCount: number; state: number } {
    return { seed: this.initialSeed, callCount: this.callCount, state: this.state };
  }

  /** Restore internal PRNG state from a snapshot */
  setState(saved: { state: number; callCount: number }): void {
    this.state = saved.state >>> 0;
    this.callCount = saved.callCount;
  }

  /** Reset to initial seed */
  reset(): void {
    this.state = this.initialSeed;
    this.callCount = 0;
  }

  /** Advance by N calls (used for replay fast-forward) */
  advance(n: number): void {
    for (let i = 0; i < n; i++) this.next();
  }
}
