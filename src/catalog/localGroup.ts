import * as THREE from 'three';
import catalogJson from '../data/local-group-galaxies.json';
// Data source: src/data/local-group-galaxies.json is lg.min.geojson from Celestial Data
// (https://github.com/dieghernan/celestial_data), BSD 3-Clause, (c) 2023 Olaf Frohn &
// Diego Hernangómez. Cite as: Frohn O, Hernangómez D (2023). "Celestial Data."
// https://doi.org/10.5281/zenodo.7561601
import type { GalaxyConfig, GalaxyShape } from '../settings';

/**
 * Local Group catalog view (issue #4).
 *
 * Maps the Local Group GeoJSON catalog onto the procedural GalaxyConfig
 * pipeline. Strictly a data mapping: no simulation logic lives here.
 *
 * Approximations, by design (read-only visualization):
 * - The catalog gives a sky direction (RA/Dec) but no distance. Major
 *   galaxies get curated true distances; the rest get a distance prior per
 *   sub-group along their true sky direction.
 * - Real star counts span 10 orders of magnitude and cannot be rendered;
 *   the star budget is distributed by morphology class with curated counts
 *   for the major galaxies.
 * - Orientation is derived from the catalog's projected axis ratio (the
 *   catalog has no 3D inclination data).
 */

// World scale: the whole Local Group (~2.2 Mpc across) spans ~4400 world
// units, within the camera far plane (8000) and zoom-out limit (5000).
const KPC_TO_WORLD_UNITS = 2;
// Arcminutes per radian: physical radius = distance * (angular radius / this).
const ARCMIN_PER_RADIAN = 3438;
// Historical calibration anchor (issue #30): the removed procedural view's
// reference radius, kept so relative star size (issue #24), cloud size
// (issue #29) and wave speed (issue #28) stay calibrated to the originally
// approved proportions.
export const PROCEDURAL_REFERENCE_RADIUS = 200;
// Fixed GMC population per catalog spiral (issue #29): independent of how
// many galaxies the view shows, unlike the procedural count split.
const DUST_CLOUDS_PER_SPIRAL = 30;

interface CatalogFeature {
  properties: {
    id: string;
    name: string;
    type: string | null;
    mag: number | null;
    dim: string | null;
    sub: string | null;
  };
  geometry: { coordinates: number[] }; // [RA deg (-180..180), Dec deg]
}

// True distances (kpc) for the galaxies whose position must be recognizable
// (issue acceptance: M31, M33, LMC, SMC) plus the other named bright members.
const CURATED_DISTANCE_KPC: Record<string, number> = {
  MilkyWay: 0,
  LMC: 50,
  SMC: 61,
  M31: 780,
  M32: 770,
  M110: 815,
  M33: 840,
  IC10: 825,
  NGC6822: 500,
  NGC147: 675,
  NGC185: 615,
  FornaxI: 138,
  LeoI: 250,
  SagittariusI: 20,
  SculptorI: 86,
};

// Distance prior (kpc) per sub-group for galaxies without curated distance.
const SUBGROUP_DISTANCE_KPC: Record<string, number> = {
  MW: 100,
  M31: 780,
  'M31?': 780,
  LG: 1200,
  'LG??': 1200,
};
const DEFAULT_DISTANCE_KPC = 1200;

// Star counts for the major galaxies (real ratios span 10^10; these preserve
// the recognizable hierarchy within the render budget).
const CURATED_STAR_COUNTS: Record<string, number> = {
  MilkyWay: 6000,
  M31: 8000,
  M33: 5000,
  LMC: 2000,
  SMC: 1200,
  NGC6822: 500,
  IC10: 400,
  M32: 400,
  M110: 500,
};

// Star counts for the remaining galaxies by morphology class.
const CLASS_STAR_COUNTS: Record<GalaxyShape | 'ufd', number> = {
  spiral: 300,
  ellipsoid: 150,
  irregular: 300,
  ufd: 50,
};

// Radius clamps (kpc) per class, applied to the radius derived from the
// catalog's angular size and the distance prior.
const RADIUS_CLAMP_KPC: Record<'spiral' | 'ellipsoid' | 'irregular' | 'ufd', [number, number]> = {
  spiral: [12, 40],
  ellipsoid: [0.5, 4],
  irregular: [0.8, 6],
  ufd: [0.4, 1],
};

// Curated morphology details the catalog does not carry (arm counts, disk
// size where `dim` is absent). The Milky Way is a barred spiral with four
// arms (Scutum-Centaurus and Perseus dominant, Sagittarius-Carina and Norma
// weaker); with the hash-default of 2 wide arms it rendered as one blob.
const CURATED_MORPHOLOGY: Record<string, {
  arms?: number;
  armWidthFactor?: number;
  radiusKpc?: number;
  centralBulgeFraction?: number;
  connectionRangeFactor?: number;
}> = {
  MilkyWay: { arms: 4, armWidthFactor: 3.5, radiusKpc: 15, centralBulgeFraction: 0.2,
              // 5.5/3.5: equalize the connection range with the procedural
              // reference (procedural armWidthFactor default 5.5 in
              // settings.ts) without widening the drawn arms (issue #36).
              connectionRangeFactor: 5.5 / 3.5 },
};

/**
 * Classify a catalog morphology string into a rendered shape.
 * Examples from the catalog: "SAb II", "SABbc I-II", "SBm V", "IBm V-VI",
 * "Im V-VI", "dIrr:", "dSph", "dSph(t)", "dE5/p", "cE2", "UFD", "GC".
 */
function classifyMorphology(type: string | null): {
  shape: GalaxyShape;
  ufd: boolean;
} | null {
  const t = (type ?? '').trim();
  if (t.startsWith('GC')) return null; // globular clusters: not galaxies (issue #20)
  if (t.includes('UFD')) return { shape: 'ellipsoid', ufd: true };
  if (t.startsWith('dSph') || t.startsWith('dE') || t.startsWith('cE')) {
    return { shape: 'ellipsoid', ufd: false };
  }
  // Magellanic/irregular: SBm (LMC, SMC), the "I*" irregular family, dIrr.
  if (t.startsWith('SBm') || t.startsWith('Sm') || t.startsWith('I') || t.startsWith('dIrr')) {
    return { shape: 'irregular', ufd: false };
  }
  if (t.startsWith('S')) return { shape: 'spiral', ufd: false };
  return { shape: 'ellipsoid', ufd: false }; // unknown: dwarf-spheroid-like
}

/** Parse "WxH" or "W" angular dimensions (arcminutes); NaN when absent. */
function parseMajorAxisArcmin(dim: string | null): number {
  if (!dim) return NaN;
  return parseFloat(dim.split('x')[0]);
}

/** Deterministic pseudo-random in [0,1) from a string (stable across runs). */
function stableHash01(id: string): number {
  let h = 2166136261;
  for (let i = 0; i < id.length; i++) {
    h ^= id.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return ((h >>> 0) % 100000) / 100000;
}

/**
 * Sky direction (RA/Dec in degrees, RA given as -180..180) to a unit vector.
 * Same convention as the catalog viewer: y = north, x/z = equatorial plane.
 */
function skyDirection(raDeg: number, decDeg: number): THREE.Vector3 {
  const ra = THREE.MathUtils.degToRad(raDeg);
  const dec = THREE.MathUtils.degToRad(decDeg);
  return new THREE.Vector3(
    Math.cos(dec) * Math.cos(ra),
    Math.sin(dec),
    Math.cos(dec) * Math.sin(ra)
  );
}

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

/**
 * Build galaxy configs for the catalog view. The star budget is distributed
 * over the catalog galaxies; when the class/curated counts exceed the
 * budget, they are scaled down proportionally.
 */
export function buildCatalogGalaxyConfigs(starBudget: number): GalaxyConfig[] {
  const features = (catalogJson as { features: CatalogFeature[] }).features;

  type Mapped = {
    id: string;
    shape: GalaxyShape;
    ufd: boolean;
    starCount: number;
    distanceKpc: number;
    majorArcmin: number;
    axisRatio: number;
    raDeg: number;
    decDeg: number;
  };
  const mapped: Mapped[] = [];

  for (const feature of features) {
    const props = feature.properties;
    const klass = classifyMorphology(props.type);
    if (!klass) continue;
    const [raDeg, decDeg] = feature.geometry.coordinates;
    if (typeof raDeg !== 'number' || typeof decDeg !== 'number') continue;
    const curDist = CURATED_DISTANCE_KPC[props.id];
    const distanceKpc =
      curDist ?? SUBGROUP_DISTANCE_KPC[props.sub ?? ''] ?? DEFAULT_DISTANCE_KPC;

    // Milky Way sits at the origin (distance 0 gives no usable radius; the
    // curated morphology table supplies its disk size).
    const majorArcmin = parseMajorAxisArcmin(props.dim);

    // Axis ratio from "WxH": visual inclination proxy (catalog has no 3D
    // inclination). Round shapes get a mild default flattening.
    const dims = (props.dim ?? '').split('x');
    const major = parseFloat(dims[0]);
    const minor = parseFloat(dims[1] ?? '');
    const axisRatio = Number.isFinite(minor) && minor > 0 && Number.isFinite(major) && major > 0
      ? clamp(minor / major, 0.15, 1)
      : 0.6;

    const starCount =
      CURATED_STAR_COUNTS[props.id] ??
      (klass.ufd ? CLASS_STAR_COUNTS.ufd : CLASS_STAR_COUNTS[klass.shape]);

    mapped.push({
      id: props.id,
      shape: klass.shape,
      ufd: klass.ufd,
      starCount,
      distanceKpc,
      majorArcmin: Number.isFinite(majorArcmin) ? majorArcmin : 5,
      axisRatio,
      raDeg,
      decDeg,
    });
  }

  // Reference contract: the first config anchors the connection scale
  // (NetworkManager maxConnectionDistance), so the Milky Way must come
  // first; the rest are ordered brightest first for determinism.
  mapped.sort((a, b) =>
    a.id === 'MilkyWay' ? -1 : b.id === 'MilkyWay' ? 1 : b.starCount - a.starCount
  );

  // Scale down proportionally when the class counts exceed the budget.
  const totalWanted = mapped.reduce((sum, g) => sum + g.starCount, 0);
  const scale = totalWanted > starBudget ? starBudget / totalWanted : 1;

  // Floor at 20 stars per galaxy so none vanish entirely; if the floored
  // counts overflow the budget (only with a very low budget), rescale once
  // with a floor of 1 instead.
  let counts = mapped.map(g => Math.max(20, Math.floor(g.starCount * scale)));
  const flooredTotal = counts.reduce((sum, c) => sum + c, 0);
  if (flooredTotal > starBudget) {
    const rescale = starBudget / flooredTotal;
    counts = counts.map(c => Math.max(1, Math.floor(c * rescale)));
  }

  const configs: GalaxyConfig[] = [];
  for (let i = 0; i < mapped.length; i++) {
    const g = mapped[i];
    const curated = CURATED_MORPHOLOGY[g.id];
    const dir = skyDirection(g.raDeg, g.decDeg);
    const distUnits = g.distanceKpc * KPC_TO_WORLD_UNITS;
    const center = dir.multiplyScalar(distUnits);

    const clampKpc = g.ufd ? RADIUS_CLAMP_KPC.ufd : RADIUS_CLAMP_KPC[g.shape];
    const radiusKpc = curated?.radiusKpc ?? clamp(
      (g.distanceKpc * (g.majorArcmin / 2)) / ARCMIN_PER_RADIAN,
      clampKpc[0],
      clampKpc[1]
    );
    const radius = radiusKpc * KPC_TO_WORLD_UNITS;

    // Radiation zone and life floor scale with the galaxy; the procedural
    // globals (50 units) would cover a whole catalog dwarf several times.
    const bulgeRadius = Math.max(0.5, radius * 0.25);
    const minDistanceFromCenter = Math.max(0.15, radius * 0.15);

    // Issue #24: scale star size and disk thickness with the galaxy radius so
    // their relative size matches the procedural view (star 0.15 on radius
    // ~200 = 0.075%). The star-scale floor keeps the smallest dwarfs' stars
    // visible; 1 keeps everything at the procedural absolute size.
    const starScale = clamp(radius / PROCEDURAL_REFERENCE_RADIUS, 0.05, 1);

    configs.push({
      position: { x: center.x, y: center.y, z: center.z },
      radius,
      arms: curated?.arms ?? (g.shape === 'spiral' ? 2 + Math.floor(stableHash01(g.id) * 2) : 0),
      armCurveFactor: 5,
      armWidthFactor: curated?.armWidthFactor ?? 5.5,
      connectionRangeFactor: curated?.connectionRangeFactor,
      centralBulgeFraction: curated?.centralBulgeFraction ?? (g.shape === 'spiral' ? 0.15 : 0),
      ageProfile: g.shape === 'irregular' ? 'young' : g.shape === 'ellipsoid' ? 'old' : 'middle-aged',
      starCount: counts[i],
      // Inclination from projected axis ratio; azimuth from sky position.
      rotation: {
        x: Math.acos(g.axisRatio),
        y: THREE.MathUtils.degToRad(g.raDeg),
        z: 0,
      },
      shape: g.shape,
      flattening: g.axisRatio,
      centralBulgeRadius: bulgeRadius,
      minDistanceFromCenter,
      starScale,
      // Procedural galaxies scatter stars over 10 units on radius ~200 (5%).
      diskThickness: radius * 0.05,
      // Issue #29: same relative cloud size as procedural (their globals are
      // 1.4-5.9% of a radius-200 galaxy); a fixed per-spiral GMC population.
      dustCloudRadiusScale: radius / PROCEDURAL_REFERENCE_RADIUS,
      dustCloudCount: g.shape === 'spiral' ? DUST_CLOUDS_PER_SPIRAL : 0,
    });
  }
  return configs;
}
