import { describe, it, expect } from 'vitest';
import { SimulationSettings } from '../../src/settings';
import { buildCatalogGalaxyConfigs } from '../../src/catalog/localGroup';

// Issue #30: the catalog view is the only view. The settings-level
// maxConnectionDistance anchors to the catalog reference galaxy (the MW,
// first in the mapper's order) via the same formula NetworkManager applies.
describe('SimulationSettings.maxConnectionDistance', () => {
  it('is the catalog reference galaxy range (40% of arm width, incl. range factor)', () => {
    const s = new SimulationSettings();
    const reference = buildCatalogGalaxyConfigs(s.maxStars)[0];
    const expected = reference.armWidthFactor * reference.radius * s.spiralArmWidthMultiplier * 0.4 *
      (reference.connectionRangeFactor ?? 1);
    expect(s.maxConnectionDistance).toBeCloseTo(expected, 10);
  });

  it('matches the MW view-wide range from the mapper contract (#46/#30)', () => {
    // The MW is curated to the historical procedural relative range:
    // 15.4% of its radius (3.5 * 5.5/3.5 * 0.07 * 0.4 = 5.5 * 0.07 * 0.4).
    const s = new SimulationSettings();
    const reference = buildCatalogGalaxyConfigs(s.maxStars)[0];
    expect(s.maxConnectionDistance / reference.radius).toBeCloseTo(5.5 * 0.07 * 0.4, 10);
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
