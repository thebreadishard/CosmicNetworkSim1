import { describe, it, expect } from 'vitest';

import * as THREE from 'three';

import { setSeed } from '../../src/rng';
import { NetworkManager } from '../../src/networkManager';
import { Star } from '../../src/entities';
import { SimulationSettings } from '../../src/settings';

// Issue #41: identical seeds must give identical simulation state; the
// fixed-quantum stepping in NetworkManager.update makes the number of RNG
// draws a function of sim time, not of frame count.
describe('seeded RNG reproducibility (issue #41)', () => {
  const run = (seed: number) => {
    setSeed(seed);
    const nm = new NetworkManager(new THREE.Scene(), new SimulationSettings());
    // No star birth during the test: birth draws index into lastGalaxies,
    // which is empty here (would throw on a lucky roll).
    nm.settings.starBirthReplacementRatio = 0;
    for (let i = 0; i < 200; i++) {
      nm.stars.push(new Star(
        new THREE.Vector3(i * 0.5, 0, 0),
        new THREE.Vector3(0, 0, 0),
        'middle-aged',
        nm.settings,
        0
      ));
    }
    // Star properties are drawn at construction; counters after a fixed-step run.
    const traits = nm.stars.map(s => [s.lifetime, s.emissionInterval, s.color.getHSL({ h: 0, s: 0, l: 0 }).h]);
    for (let i = 0; i < 600; i++) nm.update(1 / 60); // 10 sim-seconds, fixed steps
    return { traits, stats: nm.getStats() };
  };

  it('same seed → identical traits and counters', () => {
    const a = run(42);
    const b = run(42);
    expect(a.traits).toEqual(b.traits);
    expect(a.stats).toEqual(b.stats);
  }, 20000);

  it('different seed → different traits', () => {
    expect(run(43).traits).not.toEqual(run(42).traits);
  }, 20000);
});
