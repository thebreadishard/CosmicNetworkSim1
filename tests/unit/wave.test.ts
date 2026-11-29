import { describe, it, expect } from 'vitest';
import * as THREE from 'three';
import { RadioWave, Star } from '../../src/entities';
import { SimulationSettings } from '../../src/settings';

function makeWave(overrides: { settings?: SimulationSettings; maxRadius?: number; speed?: number } = {}) {
  const settings = overrides.settings ?? new SimulationSettings();
  const star = new Star(new THREE.Vector3(10, 0, 10));
  return new RadioWave(star, settings, undefined, overrides.maxRadius, overrides.speed);
}

describe('RadioWave', () => {
  it('defaults its speed to the global waveSpeed setting', () => {
    const settings = new SimulationSettings();
    const wave = makeWave({ settings });
    expect(wave.speed).toBe(settings.waveSpeed);
  });

  it('accepts a view-scaled speed override (issue #28) without touching the setting', () => {
    const settings = new SimulationSettings();
    const scaled = settings.waveSpeed * 0.094;
    const wave = makeWave({ settings, speed: scaled });
    expect(wave.speed).toBeCloseTo(scaled, 12);
    expect(settings.waveSpeed).toBe(5);
  });

  it('grows by speed * deltaTime and expires at maxRadius', () => {
    const wave = makeWave({ maxRadius: 3, speed: 2 });
    wave.update(1);
    expect(wave.radius).toBeCloseTo(2, 12);
    expect(wave.isActive).toBe(true);
    wave.update(1);
    expect(wave.isActive).toBe(false);
  });

  it('does not outlive a maxRadius of 0 (clamp path for catalog views)', () => {
    const wave = makeWave({ maxRadius: 0, speed: 5 });
    wave.update(0.016);
    expect(wave.isActive).toBe(false);
  });
});
