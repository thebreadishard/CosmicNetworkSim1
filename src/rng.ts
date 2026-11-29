/**
 * Seeded RNG for simulation paths (issue #41).
 *
 * All simulation randomness flows through `random()` instead of Math.random()
 * so that a fixed `simSeed` produces reproducible runs: identical civ and
 * connection counters across runs, which makes comparative measurements (e.g.
 * the #36 parity gap) single-run instead of averaged over noise. Unseeded
 * (simSeed 0) it passes through to Math.random(), preserving today's behavior.
 */

// null = unseeded → passthrough to Math.random().
let state: number | null = null;

export function setSeed(seed: number): void {
  state = seed > 0 ? seed >>> 0 : null;
}

export function random(): number {
  if (state === null) return Math.random();
  // mulberry32: tiny, fast, good enough distribution for chance events.
  state = (state + 0x6d2b79f5) | 0;
  let t = state;
  t = Math.imul(t ^ (t >>> 15), t | 1);
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
}
