import { describe, it, expect } from 'vitest';
import { SeededRNG } from '../src/rng.js';

describe('SeededRNG — determinism', () => {
  it('same seed produces same sequence', () => {
    const rng1 = new SeededRNG(42);
    const rng2 = new SeededRNG(42);
    const seq1 = Array.from({ length: 100 }, () => rng1.next());
    const seq2 = Array.from({ length: 100 }, () => rng2.next());
    expect(seq1).toEqual(seq2);
  });

  it('different seeds produce different sequences', () => {
    const rng1 = new SeededRNG(42);
    const rng2 = new SeededRNG(43);
    const seq1 = Array.from({ length: 10 }, () => rng1.next());
    const seq2 = Array.from({ length: 10 }, () => rng2.next());
    expect(seq1).not.toEqual(seq2);
  });

  it('string seed is deterministic', () => {
    const rng1 = new SeededRNG('scenario-1');
    const rng2 = new SeededRNG('scenario-1');
    expect(rng1.next()).toBe(rng2.next());
  });

  it('reset() restarts the sequence', () => {
    const rng = new SeededRNG(100);
    const first = rng.next();
    rng.next(); rng.next(); rng.next();
    rng.reset();
    expect(rng.next()).toBe(first);
  });

  it('nextInt is always in range', () => {
    const rng = new SeededRNG(7);
    for (let i = 0; i < 1000; i++) {
      const val = rng.nextInt(5, 15);
      expect(val).toBeGreaterThanOrEqual(5);
      expect(val).toBeLessThanOrEqual(15);
    }
  });

  it('nextBool respects probability', () => {
    const rng = new SeededRNG(999);
    const trueCount = Array.from({ length: 10000 }, () => rng.nextBool(0.3)).filter(Boolean).length;
    expect(trueCount).toBeGreaterThan(2500);
    expect(trueCount).toBeLessThan(3700);
  });

  it('pick selects from array', () => {
    const rng = new SeededRNG(1);
    const arr = ['a', 'b', 'c', 'd', 'e'];
    for (let i = 0; i < 100; i++) {
      expect(arr).toContain(rng.pick(arr));
    }
  });

  it('shuffle produces different order', () => {
    const rng = new SeededRNG(5);
    const arr = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10];
    const shuffled = rng.shuffle(arr);
    expect(shuffled).toHaveLength(arr.length);
    expect(shuffled).not.toEqual(arr); // Very unlikely to be identical
    expect(shuffled.sort()).toEqual(arr.sort());
  });

  it('advance() is equivalent to calling next() N times', () => {
    const rng1 = new SeededRNG(77);
    const rng2 = new SeededRNG(77);
    for (let i = 0; i < 50; i++) rng1.next();
    rng2.advance(50);
    expect(rng1.next()).toBe(rng2.next());
  });
});
