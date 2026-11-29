import { describe, it, expect } from 'vitest';
import { SimulationSettings } from '../../src/settings';

describe('SimulationSettings.maxConnectionDistance', () => {
  it('is 40% of the reference galaxy arm width', () => {
    const s = new SimulationSettings();
    const config = s.galaxyConfigs[0];
    const expected = config.armWidthFactor * config.radius * s.spiralArmWidthMultiplier * 0.4;
    expect(s.maxConnectionDistance).toBeCloseTo(expected, 10);
  });

  it('follows the reference config, not later galaxies', () => {
    const s = new SimulationSettings();
    const first = s.galaxyConfigs[0];
    const last = s.galaxyConfigs[s.galaxyConfigs.length - 1];
    if (first.radius === last.radius && first.armWidthFactor === last.armWidthFactor) {
      return; // procedural configs happen to share dimensions; nothing to assert
    }
    // Spread would drop the class getter; mutate a fresh instance instead.
    const withOtherRadius = new SimulationSettings();
    withOtherRadius.galaxyConfigs = [last, ...s.galaxyConfigs.slice(1)];
    expect(withOtherRadius.maxConnectionDistance).toBeGreaterThan(s.maxConnectionDistance);
  });

  it('stays positive after sanitize', () => {
    const s = new SimulationSettings();
    s.waveSpeed = -5;
    s.waveMaxRadius = -1;
    s.sanitize();
    expect(s.waveSpeed).toBeGreaterThanOrEqual(0.1);
    expect(s.waveMaxRadius).toBeGreaterThanOrEqual(1);
    expect(s.maxConnectionDistance).toBeGreaterThan(0);
  });
});
