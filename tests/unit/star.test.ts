import { describe, it, expect, vi, afterEach } from 'vitest';
import * as THREE from 'three';
import { Star } from '../../src/entities';
import { SimulationSettings } from '../../src/settings';

afterEach(() => {
  vi.restoreAllMocks();
});

describe('Star activation timing (issue #37)', () => {
  it('timestamps activation with the sim clock passed to update, not the wall clock', () => {
    const star = new Star(new THREE.Vector3(50, 0, 50)); // outside the central bulge
    star.canSupportLife = true;
    star.hasDormantPlanet = false;

    // Force the activation branch: random < activationChance * deltaTime.
    vi.spyOn(Math, 'random').mockReturnValue(0);
    const settings = new SimulationSettings();

    star.update(0.016, 1234.5);
    expect(star.isActive).toBe(true);
    expect(star.activationTime).toBeCloseTo(1234.5, 9);
    expect(settings).toBeDefined(); // settings-independent invariant
  });

  it('does not activate while a burst of random rolls misses the chance window', () => {
    const star = new Star(new THREE.Vector3(50, 0, 50));
    star.canSupportLife = true;
    star.hasDormantPlanet = false;

    // random=0.999 always misses activationChance * dt (<< 1).
    vi.spyOn(Math, 'random').mockReturnValue(0.999);
    star.update(0.016, 100);
    expect(star.isActive).toBe(false);
    expect(star.activationTime).toBeNull();
  });
});
