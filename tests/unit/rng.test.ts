import { describe, it, expect, beforeEach, vi, afterEach } from 'vitest';
import { setSeed, random } from '../../src/rng';

afterEach(() => {
  setSeed(0); // back to passthrough so other tests are unaffected
  vi.restoreAllMocks();
});

describe('rng (issue #41)', () => {
  it('is unseeded by default: values are valid probabilities', () => {
    for (let i = 0; i < 100; i++) {
      const v = random();
      expect(v).toBeGreaterThanOrEqual(0);
      expect(v).toBeLessThan(1);
    }
  });

  it('produces an identical sequence for the same seed', () => {
    setSeed(42);
    const first = Array.from({ length: 10 }, () => random());
    setSeed(42);
    const second = Array.from({ length: 10 }, () => random());
    expect(second).toEqual(first);
  });

  it('produces different sequences for different seeds', () => {
    setSeed(42);
    const a = Array.from({ length: 10 }, () => random());
    setSeed(43);
    const b = Array.from({ length: 10 }, () => random());
    expect(a).not.toEqual(b);
  });

  it('treats seed 0 as unseeded (passthrough, not a degenerate sequence)', () => {
    setSeed(42);
    random();
    setSeed(0);
    // With passthrough the sequence must not be reset to the seed 42 stream;
    // a mock proves we delegated to Math.random.
    const spy = vi.spyOn(Math, 'random').mockReturnValue(0.5);
    expect(random()).toBe(0.5);
    expect(spy).toHaveBeenCalled();
  });
});
