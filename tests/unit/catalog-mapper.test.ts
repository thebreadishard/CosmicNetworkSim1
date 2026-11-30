import { describe, it, expect } from 'vitest';
import { buildCatalogGalaxyConfigs } from '../../src/catalog/localGroup';
import { SimulationSettings } from '../../src/settings';

// The procedural reference radius lives in localGroup.ts; the mapper derives
// relative sizes from it (issues #24, #29, #28 all chain on this value).
const PROCEDURAL_REFERENCE_RADIUS = 200;

describe('buildCatalogGalaxyConfigs', () => {
  const configs = buildCatalogGalaxyConfigs(new SimulationSettings().maxStars);
  const milkyWay = configs[0];

  it('puts the Milky Way first at its curated radius (reference galaxy)', () => {
    expect(milkyWay).toBeDefined();
    // Curated MW radius is 15 kpc, mapped at 2 world units per kpc.
    expect(milkyWay.radius).toBe(30);
  });

  it('scales dust clouds to the procedural relative size (issue #29)', () => {
    const expected = milkyWay.radius / PROCEDURAL_REFERENCE_RADIUS;
    expect(milkyWay.dustCloudRadiusScale).toBeCloseTo(expected, 12);
    expect(milkyWay.dustCloudRadiusScale).toBeLessThan(0.5);
  });

  it('gives every spiral a fixed GMC population and non-spirals none (issue #29)', () => {
    for (const config of configs) {
      if (config.shape === 'spiral') {
        expect(config.dustCloudCount).toBe(30);
      } else {
        expect(config.dustCloudCount).toBe(0);
      }
    }
  });

  it('clamps star scale into [0.05, 1] (issue #24)', () => {
    for (const config of configs) {
      expect(config.starScale).toBeGreaterThanOrEqual(0.05);
      expect(config.starScale).toBeLessThanOrEqual(1);
    }
    // The MW (radius 30 of 200) must be visibly downscaled, not clamped.
    expect(milkyWay.starScale).toBeCloseTo(0.15, 6);
  });

  it('keeps disk thickness at 5% of radius like the procedural view', () => {
    expect(milkyWay.diskThickness).toBeCloseTo(milkyWay.radius * 0.05, 12);
  });

  it('carries the connection-range factor on the reference galaxy only (issue #36)', () => {
    // The curated MW must pass the factor through so the reference config's
    // connection range matches the procedural view (5.5/3.5) despite the
    // narrower drawn arms (3.5).
    expect(milkyWay.connectionRangeFactor).toBeCloseTo(5.5 / 3.5, 12);
    for (const config of configs.slice(1)) {
      expect(config.connectionRangeFactor).toBeUndefined();
    }
  });
});
