import { Scene, Vector3, PerspectiveCamera } from 'three';
import * as THREE from 'three';
import { Star, RadioWave, Connection, DustCloud } from './entities';
import { SimLod, CATCH_UP_BUDGET_MS, NOMINAL_STEP_SECONDS } from './simLod';
import { updateConnectionVisibility } from './connectionLod';
import { SimulationSettings, GalaxyConfig } from './settings';
import { buildCatalogGalaxyConfigs, PROCEDURAL_REFERENCE_RADIUS } from './catalog/localGroup';
import { SpatialGrid } from './spatialGrid';
import { setSeed, random } from './rng';
import { ArmGlow } from './armGlow';

/**
 * Manages the galaxy: stars, waves, and connections.
 * Responsible for creation, updates, and statistics.
 */

// Cap on accumulated sim time per rendered frame (issue #41): at most four
// fixed quanta per frame, so a slow frame costs ≤4x and the sim degrades to
// slow motion instead of hitching (e.g. background tab).
const MAX_STEP_ACCUMULATOR_SECONDS = 4 * NOMINAL_STEP_SECONDS;

export class NetworkManager {
  scene: Scene;
  settings: SimulationSettings;

  stars: Star[] = [];
  waves: RadioWave[] = [];
  connections: Connection[] = [];
  dustClouds: DustCloud[] = [];
  private armGlows: ArmGlow[] = [];
  // Sim-level LOD: per-galaxy dormancy (issue #3). Dormant galaxies stop
  // simulating and accumulate a time debt, repaid statistically on return.
  private simLod = new SimLod();
  // Stars waiting for their time-debt catch-up, processed within a per-frame
  // budget so returning to a galaxy never hitches.
  private catchUpQueue: Array<{ star: Star; debt: number }> = [];
  // Keep last generated galaxy configs so dust generation can align with arms
  private lastGalaxies: Array<{
    center: Vector3;
    radius: number;
    arms: number;
    count: number;
    config?: GalaxyConfig;
  }> = [];
  // Configs actually used by the last initializeGalaxy: catalog-derived
  // ones (issue #30: the catalog view is the only view).
  private activeGalaxyConfigs: GalaxyConfig[] = [];
  // Connection distance derived from the active set's reference galaxy
  // (first config). Catalog dwarfs are far smaller than procedural galaxies,
  // so the connection scale must follow the view, not the global setting.
  private maxConnectionDistance: number;

  // Wave speed in world units/s (issue #28 calibrated it relatively to the
  // reference galaxy; with the single catalog view, #30, no view-scale
  // factor remains). Precomputed so wave creation and the handshake share
  // one expression.
  private scaledWaveSpeed: number;

  // Spatial partitioning for performance
  private waveGrid: SpatialGrid<RadioWave>;
  private dustGrid: SpatialGrid<DustCloud>;
  private starGrid: SpatialGrid<Star>;

  // Hooks / UI flags expected by main.ts
  onSupernovaFlash?: () => void;
  showWaves: boolean = true;

  constructor(scene: Scene, settings?: SimulationSettings) {
    this.scene = scene;
    // Use fresh settings instead of loading from localStorage to ensure updates apply
    this.settings = settings ?? new SimulationSettings();
    this.settings.sanitize();
    this.maxConnectionDistance = this.settings.maxConnectionDistance;
    this.scaledWaveSpeed = this.settings.waveSpeed;
    
    // Initialize spatial grids with appropriate cell sizes
    // Wave grid: cell size = max wave radius * 2 for efficient intersection checks
    this.waveGrid = new SpatialGrid<RadioWave>(
      this.settings.waveMaxRadius * 2,
      new Vector3(-1000, -100, -1000),
      new Vector3(1000, 100, 1000)
    );
    
    // Dust grid: cell size based on typical cloud radius
    this.dustGrid = new SpatialGrid<DustCloud>(
      this.settings.dustCloudMinRadius + this.settings.dustCloudRadiusRange,
      new Vector3(-1000, -100, -1000),
      new Vector3(1000, 100, 1000)
    );
    
    // Star grid: cell size = max connection distance for efficient neighbor lookups
    this.starGrid = new SpatialGrid<Star>(
      this.maxConnectionDistance,
      new Vector3(-1000, -100, -1000),
      new Vector3(1000, 100, 1000)
    );
  }

  // Builds the configured galaxies; star counts come from the catalog
  // configs (issue #30: the catalog view is the only view).
  initializeGalaxy() {
    this.clearSceneObjects();
    this.activeGalaxyConfigs = buildCatalogGalaxyConfigs(this.settings.maxStars);
    this.lastGalaxies = [];
    // Fresh galaxies start active with no time debt; drop pending catch-ups
    this.simLod.reset(this.activeGalaxyConfigs.length);
    // Seed the sim RNG per run (issue #41): simSeed 0 keeps true randomness.
    setSeed(this.settings.simSeed);
    this.catchUpQueue.length = 0;
    // Fresh sim clock: old activation timestamps are gone with the stars
    this.simTime = 0;

    // Connection scale follows the reference galaxy (first config; the
    // catalog mapper puts the Milky Way first). The optional
    // connectionRangeFactor decouples the range from the VISUAL arm width
    // (issue #36): the MW's curated armWidthFactor 3.5 would give 9.8% of
    // the galaxy radius as range vs the procedural 15.4%, halving the
    // candidate-neighbor density and with it connection parity.
    const reference = this.activeGalaxyConfigs[0];
    this.maxConnectionDistance =
      reference.armWidthFactor * reference.radius *
      this.settings.spiralArmWidthMultiplier * 0.4 *
      (reference.connectionRangeFactor ?? 1);
    // Wave speed (issue #28 calibration): settings.waveSpeed is defined in
    // world units/s on the historical procedural reference radius (200), a
    // relative expansion of 2.5%/s. Scale it to the reference galaxy so the
    // approved pacing survives the single-view re-anchor (#30): with the MW
    // (radius 30, #46 range factor) this equals the old view-relative speed.
    this.scaledWaveSpeed =
      this.settings.waveSpeed * reference.radius / PROCEDURAL_REFERENCE_RADIUS;
    // Recreate the star grid so its cell size tracks the connection distance
    this.starGrid = new SpatialGrid<Star>(
      this.maxConnectionDistance,
      new Vector3(-1000, -100, -1000),
      new Vector3(1000, 100, 1000)
    );

    // Use galaxy configs from settings for varied, deterministic galaxies
    for (let i = 0; i < this.activeGalaxyConfigs.length; i++) {
      const config = this.activeGalaxyConfigs[i];
      const center = new Vector3(
        config.position.x,
        config.position.y,
        config.position.z
      );
      // Use per-galaxy star count from config
      const galaxyStarCount = Math.min(config.starCount, this.settings.maxStars);
      this.createGalaxyByShape(config, center, galaxyStarCount, i);
      this.lastGalaxies.push({
        center: center.clone(),
        radius: config.radius,
        arms: config.arms,
        count: galaxyStarCount,
        config  // Store config for dust generation
      });

      // Soft glow per spiral arm; other shapes have no arms
      if ((config.shape ?? 'spiral') === 'spiral') {
        const armGlow = new ArmGlow(this.settings);
        for (let armIndex = 0; armIndex < config.arms; armIndex++) {
          armGlow.generateArmGlow(
            center,
            config.radius,
            config.arms,
            armIndex,
            config.armCurveFactor,
            config.armWidthFactor,
            this.scene,
            config.rotation // Pass rotation to arm glow
          );
        }
        this.armGlows.push(armGlow);
      }
    }
  }

  /**
   * Create `count` stars of one galaxy according to its shape. Also used to
   * spawn single replacement stars (star birth).
   */
  private createGalaxyByShape(config: GalaxyConfig, center: Vector3, count: number, galaxyIndex: number): void {
    switch (config.shape ?? 'spiral') {
      case 'ellipsoid':
        this.createEllipsoidalGalaxy(center, count, config.radius, config, galaxyIndex);
        break;
      case 'irregular':
        this.createIrregularGalaxy(center, count, config.radius, config, galaxyIndex);
        break;
      default:
        this.createSpiralGalaxy(center, count, config.radius, config.arms, config, galaxyIndex);
    }
  }

  /** Shared star bookkeeping for all shape generators. */
  private addStar(position: Vector3, center: Vector3, profile: 'young' | 'middle-aged' | 'old', config: GalaxyConfig | undefined, galaxyIndex: number): void {
    const star = new Star(position, center, profile, this.settings, galaxyIndex, config?.minDistanceFromCenter, config?.starScale);
    this.stars.push(star);
    this.scene.add(star.mesh);
  }

  generateDustClouds(count: number) {
    // If we have lastGalaxies recorded, place clouds aligned to their arms
    if (this.lastGalaxies && this.lastGalaxies.length > 0) {
      for (const g of this.lastGalaxies) {
        // Catalog configs carry their own GMC population (issue #29);
        // otherwise the global count is split across the galaxies.
        const perG = g.config?.dustCloudCount ?? Math.max(4, Math.floor(count / (this.lastGalaxies.length || 1)));
        if (perG <= 0) continue;
        // Use per-galaxy config if available
        const twist = g.config?.armCurveFactor ?? this.settings.armCurveFactor;
        const armWidthFactor = g.config?.armWidthFactor ?? this.settings.armWidthFactor;
        const armWidth = armWidthFactor * (g.radius * this.settings.dustCloudArmWidthMultiplier);
        const diskThickness = g.config?.diskThickness ?? this.settings.diskThickness;
        // Same relative cloud size as the procedural view (issue #29); the
        // blocking radius is the same value, so visuals and mechanics agree.
        const radiusScale = g.config?.dustCloudRadiusScale ?? 1;

        for (let a = 0; a < g.arms; a++) {
          for (let s = 0; s < Math.ceil(perG / g.arms); s++) {
            // Issue #34: a small fraction of clouds forms between the arms,
            // matching the real arm/interarm population ratio.
            const interarm = random() < this.settings.dustCloudInterarmFraction;

            // t goes 0..1 along the arm; bias slightly towards outer regions.
            // Interarm clouds take a uniform angle and radial position.
            const t = interarm
              ? 0.3 + random() * 0.6
              : Math.max(this.settings.dustCloudRadialStart / 5, Math.pow((s + random()) / (perG / g.arms), this.settings.spiralRadialDistributionPower));
            const r = (this.settings.dustCloudRadialStart + this.settings.dustCloudRadialEnd * t) * g.radius;
            const baseAngle = interarm
              ? random() * Math.PI * 2
              : (a / g.arms) * Math.PI * 2;
            const angle = baseAngle + twist * (r / g.radius) + (random() - 0.5) * this.settings.dustCloudAngleJitter;

            const perp = (random() - 0.5) * armWidth;
            const localPos = new Vector3(
              Math.cos(angle) * r - Math.sin(angle) * perp,
              (random() - 0.5) * diskThickness * this.settings.dustCloudThicknessFactor,
              Math.sin(angle) * r + Math.cos(angle) * perp
            );

            // Arm tangent in the galaxy-local frame: derivative of the
            // spiral (angle = base + twist*r/R) with respect to r, giving
            // the direction the cloud stretches along (issue #34).
            const k = (twist * r) / g.radius;
            const armTangent = new Vector3(
              Math.cos(angle) - k * Math.sin(angle),
              0,
              Math.sin(angle) + k * Math.cos(angle)
            ).normalize();
            const stretch = this.settings.dustCloudArmStretchMin +
              random() * (this.settings.dustCloudArmStretchMax - this.settings.dustCloudArmStretchMin);

            // Apply galaxy rotation if config provided
            this.rotateLocal(localPos, g.config?.rotation);
            const worldTangent = this.rotateLocal(armTangent, g.config?.rotation);

            const cloudPos = new Vector3(
              g.center.x + localPos.x,
              g.center.y + localPos.y,
              g.center.z + localPos.z
            );

            const rad = (this.settings.dustCloudMinRadius + random() * this.settings.dustCloudRadiusRange) * radiusScale;
            const cloud = new DustCloud(cloudPos, rad, {
              // Interarm clouds are lumpy but not arm-stretched.
              armTangent: interarm ? undefined : worldTangent,
              armStretch: stretch,
              perpSqueeze: this.settings.dustCloudPerpSqueeze,
              verticalSquash: this.settings.dustCloudVerticalSquash,
              opacity: this.settings.dustCloudOpacity,
            });
            this.dustClouds.push(cloud);
            this.dustGrid.insert(cloud.position, cloud);
            this.scene.add(cloud.mesh);
          }
        }
      }
    } else {
      // Fallback: few scattered clouds
      const perGalaxy = Math.max(6, Math.floor(count / 3));
      const galaxyCenters = [
        new Vector3(-this.settings.diskRadius * 0.6, 0, 0),
        new Vector3(this.settings.diskRadius * 0.6, 0, 0),
        new Vector3(0, 0, this.settings.diskRadius * 0.6),
      ];

      for (const center of galaxyCenters) {
        for (let i = 0; i < perGalaxy; i++) {
          const angle = random() * Math.PI * 2;
          const dist = (random() * 0.6 + 0.4) * (this.settings.diskRadius * 0.2);
          const pos = new Vector3(
            center.x + Math.cos(angle) * dist,
            center.y + (random() - 0.5) * this.settings.diskThickness * this.settings.dustCloudThicknessFactor * this.settings.dustCloudFallbackThicknessMultiplier,
            center.z + Math.sin(angle) * dist
          );
          const r = this.settings.dustCloudMinRadius * this.settings.dustCloudFallbackRadiusMultiplier + random() * this.settings.dustCloudRadiusRange * this.settings.dustCloudFallbackRangeMultiplier;
          const cloud = new DustCloud(pos, r);
          this.dustClouds.push(cloud);
          this.dustGrid.insert(cloud.position, cloud);
          this.scene.add(cloud.mesh);
        }
      }
    }
  }

  /**
   * Rotate a galaxy-local position by the config's Euler rotation.
   */
  private rotateLocal(pos: Vector3, rotation: { x: number; y: number; z: number } | undefined): Vector3 {
    if (!rotation) return pos;
    const euler = new THREE.Euler(rotation.x, rotation.y, rotation.z, 'XYZ');
    const quaternion = new THREE.Quaternion().setFromEuler(euler);
    return pos.applyQuaternion(quaternion);
  }

  /**
   * Create a spiral galaxy at a center point.
   * - center: galaxy center position
   * - count: number of stars
   * - radius: approximate disk radius
   * - arms: number of spiral arms
   * - config: optional per-galaxy configuration overrides
   */
  private createSpiralGalaxy(center: Vector3, count: number, radius: number, arms: number, config?: GalaxyConfig, galaxyIndex: number = 0) {
    // Use per-galaxy config if provided, otherwise fall back to global settings
    const twist = config?.armCurveFactor ?? this.settings.armCurveFactor;
    const armWidthFactor = config?.armWidthFactor ?? this.settings.armWidthFactor;
    const armWidth = armWidthFactor * (radius * this.settings.spiralArmWidthMultiplier);
    const diskThickness = config?.diskThickness ?? this.settings.diskThickness;
    const bulgeFraction = config?.centralBulgeFraction ?? this.settings.centralBulgeFraction;
    const ageProfile = config?.ageProfile ?? 'middle-aged';
    const bulgeRadius = config?.centralBulgeRadius ?? this.settings.centralBulgeRadius;

    // Calculate how many stars go in the central bulge vs spiral arms
    const bulgeCount = Math.floor(count * bulgeFraction);
    const armCount = count - bulgeCount;

    // Generate central bulge stars (dense spherical distribution)
    for (let i = 0; i < bulgeCount; i++) {
      // Spherical distribution within centralBulgeRadius
      const theta = random() * Math.PI * 2;
      const phi = Math.acos(2 * random() - 1);
      const r = Math.pow(random(), 0.5) * bulgeRadius;

      const localPos = this.rotateLocal(new Vector3(
        r * Math.sin(phi) * Math.cos(theta),
        r * Math.sin(phi) * Math.sin(theta),
        r * Math.cos(phi)
      ), config?.rotation);

      const position = new Vector3(center.x + localPos.x, center.y + localPos.y, center.z + localPos.z);

      // Bulge stars follow galaxy age profile, mostly old
      const profile = ageProfile === 'young' ? (random() < this.settings.youngStarBulgeProbability ? 'young' : 'middle-aged') :
                     (random() < this.settings.spiralOldStarProbability ? 'old' : 'middle-aged');
      this.addStar(position, center, profile, config, galaxyIndex);
    }

    // Generate spiral arm stars
    for (let i = 0; i < armCount; i++) {
      // radial distribution biased towards center, starting outside bulge
      const t = Math.pow(random(), this.settings.spiralRadialDistributionPower);
      const r = bulgeRadius + t * Math.max(0, radius - bulgeRadius);
      const armIndex = Math.floor(random() * arms);
      const baseAngle = (armIndex / arms) * Math.PI * 2;

      // angle follows a logarithmic-ish spiral
      const angle = baseAngle + twist * (r / radius) + (random() - 0.5) * this.settings.spiralAngleJitter;

      // position with small perpendicular noise to create arm thickness
      const perpNoise = (random() - 0.5) * armWidth;
      const localPos = this.rotateLocal(new Vector3(
        Math.cos(angle) * r - Math.sin(angle) * perpNoise,
        (random() - 0.5) * diskThickness,
        Math.sin(angle) * r + Math.cos(angle) * perpNoise
      ), config?.rotation);

      const position = new Vector3(center.x + localPos.x, center.y + localPos.y, center.z + localPos.z);

      // Star color distribution based on galaxy age profile
      let profile: 'young' | 'middle-aged' | 'old';
      if (ageProfile === 'young') {
        // Young galaxies have more young stars in arms
        profile = r < radius * this.settings.spiralYoungStarRadiusFraction ? 'young' :
                 (random() < this.settings.youngGalaxyYoungStarProbability ? 'young' : 'middle-aged');
      } else if (ageProfile === 'old') {
        // Old galaxies have mostly old stars
        profile = random() < this.settings.oldGalaxyOldStarProbability ? 'old' : 'middle-aged';
      } else {
        // Middle-aged: standard distribution
        profile = r < radius * this.settings.spiralYoungStarRadiusFraction ? 'young' :
                 (random() < this.settings.spiralYoungStarProbability ? 'young' : 'middle-aged');
      }

      this.addStar(position, center, profile, config, galaxyIndex);
    }
  }

  /**
   * Create an ellipsoidal galaxy (catalog view: E/dE/dSph/UFD): a smooth
   * 3D ellipsoid without arms or dust. Flattening (minor/major) comes from
   * the catalog's projected axis ratio.
   */
  private createEllipsoidalGalaxy(center: Vector3, count: number, radius: number, config: GalaxyConfig, galaxyIndex: number) {
    const flattening = config.flattening ?? 0.6;

    for (let i = 0; i < count; i++) {
      // Denser toward the center (r^1.5 bias), flattened on the local y-axis
      const r = Math.pow(random(), 1.5) * radius;
      const theta = random() * Math.PI * 2;
      const phi = Math.acos(2 * random() - 1);
      const localPos = this.rotateLocal(new Vector3(
        r * Math.sin(phi) * Math.cos(theta),
        r * Math.cos(phi) * flattening,
        r * Math.sin(phi) * Math.sin(theta)
      ), config.rotation);

      const position = new Vector3(center.x + localPos.x, center.y + localPos.y, center.z + localPos.z);

      // Old populations dominate ellipticals and spheroidals
      const profile = random() < this.settings.oldGalaxyOldStarProbability ? 'old' : 'middle-aged';
      this.addStar(position, center, profile, config, galaxyIndex);
    }
  }

  /**
   * Create an irregular galaxy (catalog view: Im/IBm/dIrr, incl. LMC/SMC):
   * a few dense clumps plus a diffuse component, slightly flattened.
   */
  private createIrregularGalaxy(center: Vector3, count: number, radius: number, config: GalaxyConfig, galaxyIndex: number) {
    const flattening = config.flattening ?? 0.5;
    const clumpCount = Math.max(2, Math.min(8, Math.floor(count / 200) + 2));

    const clumps: Vector3[] = [];
    for (let c = 0; c < clumpCount; c++) {
      const theta = random() * Math.PI * 2;
      const phi = Math.acos(2 * random() - 1);
      const r = random() * radius * 0.6;
      clumps.push(new Vector3(
        r * Math.sin(phi) * Math.cos(theta),
        r * Math.cos(phi) * flattening,
        r * Math.sin(phi) * Math.sin(theta)
      ));
    }

    for (let i = 0; i < count; i++) {
      let localPos: Vector3;
      if (random() < 0.7) {
        // Cluster around a random clump
        const clump = clumps[Math.floor(random() * clumpCount)];
        const spread = radius * 0.25;
        localPos = new Vector3(
          clump.x + (random() + random() - 1) * spread,
          clump.y + (random() + random() - 1) * spread * flattening,
          clump.z + (random() + random() - 1) * spread
        );
      } else {
        // Diffuse component across the galaxy
        const theta = random() * Math.PI * 2;
        const phi = Math.acos(2 * random() - 1);
        const r = random() * radius;
        localPos = new Vector3(
          r * Math.sin(phi) * Math.cos(theta),
          r * Math.cos(phi) * flattening,
          r * Math.sin(phi) * Math.sin(theta)
        );
      }
      this.rotateLocal(localPos, config.rotation);

      const position = new Vector3(center.x + localPos.x, center.y + localPos.y, center.z + localPos.z);

      // Young populations dominate irregulars
      const profile = random() < this.settings.youngGalaxyYoungStarProbability ? 'young' : 'middle-aged';
      this.addStar(position, center, profile, config, galaxyIndex);
    }
  }

  // Sim clock (seconds of simulated time, speed-slider scaled) that drives
  // activation timestamps and handshake pacing (issue #37): wall-clock time
  // kept running while paused, so handshakes could complete across a pause.
  private simTime: number = 0;

  // Fixed-quantum stepping (issue #41): randomness draws must depend on
  // simulated time, not on frame count — otherwise identical seeds still
  // diverge through frame-rate jitter. The accumulator is capped so a
  // background tab degrades to slow motion instead of a hitch.
  private stepAccumulator = 0;

  update(deltaTime: number, camera?: PerspectiveCamera) {
    this.stepAccumulator = Math.min(
      this.stepAccumulator + deltaTime,
      MAX_STEP_ACCUMULATOR_SECONDS
    );
    while (this.stepAccumulator >= NOMINAL_STEP_SECONDS) {
      this.step(NOMINAL_STEP_SECONDS, camera);
      this.stepAccumulator -= NOMINAL_STEP_SECONDS;
    }
    // Catch-up budget is per rendered frame, not per sim step.
    this.processCatchUp();
  }

  private step(deltaTime: number, camera?: PerspectiveCamera) {
    // deltaTime already includes the speed slider (main.ts scales it), so
    // simTime is true simulated time (issue #37).
    this.simTime += deltaTime;
    // Sim-level LOD: decide per galaxy whether it simulates this frame
    // (O(galaxies): one projection per galaxy) and start catch-up for
    // galaxies that returned to view with a time debt.
    if (camera) {
      const returned = this.simLod.update(
        this.lastGalaxies,
        camera,
        deltaTime,
        this.settings.galaxyGlowPixelThreshold
      );
      for (const { index, debt } of returned) {
        this.queueCatchUp(index, debt);
      }
    }

    // Update stars and emit waves when stars trigger emissions
    for (const star of this.stars) {
      // Dormant galaxies do not simulate; their state is frozen and their
      // time debt is repaid via catchUpStar when they return to view.
      if (this.simLod.isDormant(star.galaxyIndex)) continue;
      star.update(deltaTime, this.simTime);
      if (star.consumeEmission()) {
        const wave = new RadioWave(
          star,
          this.settings,
          this.lastGalaxies[star.galaxyIndex]?.config?.rotation,
          // Waves cannot connect anything beyond maxConnectionDistance
          // (updateConnections skips those pairs), so cap the front there;
          // in catalog view this is far smaller than waveMaxRadius.
          Math.min(this.settings.waveMaxRadius, this.maxConnectionDistance),
          // View-scaled speed (issue #28) so relative expansion matches
          // the procedural view.
          this.scaledWaveSpeed
        );
        this.addWave(wave);
      }

      // Handle supernova trigger
      if (star.isGoingSupernova) {
        star.isGoingSupernova = false;
        if (this.onSupernovaFlash) this.onSupernovaFlash();
      }
    }

    // Remove dead stars and their connections
    const deadStars = new Set<number>();
    for (let i = this.stars.length - 1; i >= 0; i--) {
      const star = this.stars[i];
      if (!star.isAlive()) {
        deadStars.add(star.id);
        // Properly dispose of Three.js resources
        star.mesh.geometry.dispose();
        (star.mesh.material as THREE.Material).dispose();
        if (star.mesh.parent) this.scene.remove(star.mesh);
        // Remove point light if it exists
        if (star.mesh.children.length > 0) {
          const light = star.mesh.children[0];
          if (light.parent) star.mesh.remove(light);
        }
        this.stars.splice(i, 1);
      }
    }

    // Star birth: occasionally spawn new stars at low rate
    if (this.stars.length < this.settings.maxStars && 
        this.stars.length < this.settings.starBirthPopulationThreshold) {
      // Random chance based on replacement ratio
      if (random() < this.settings.starBirthReplacementRatio * deltaTime / this.settings.starBirthTimeDivisor) {
        // Spawn in a random galaxy (dormant galaxies get no new stars)
        const galaxyIndex = Math.floor(random() * this.lastGalaxies.length);
        const galaxy = this.lastGalaxies[galaxyIndex];
        if (galaxy.config && !this.simLod.isDormant(galaxyIndex)) {
          this.createGalaxyByShape(galaxy.config, galaxy.center, 1, galaxyIndex); // Spawn just 1 star
        }
      }
    }

    // Remove connections where either star has become inactive or dead
    for (let i = this.connections.length - 1; i >= 0; i--) {
      const conn = this.connections[i];
      if (!conn.star1.isActive || !conn.star2.isActive || 
          deadStars.has(conn.star1.id) || deadStars.has(conn.star2.id)) {
        // Properly dispose of Three.js resources
        if (conn.line) {
          conn.line.geometry.dispose();
          (conn.line.material as THREE.Material).dispose();
          if (conn.line.parent) this.scene.remove(conn.line);
        }
        this.connections.splice(i, 1);
      }
    }

    // Update waves and remove finished ones
    for (let i = this.waves.length - 1; i >= 0; i--) {
      const wave = this.waves[i];
      wave.update(deltaTime);
      if (!wave.isActive) {
        // Properly dispose of Three.js resources
        wave.dispose(this.scene);
        this.waves.splice(i, 1);
      }
    }

    // Rebuild wave grid each frame (waves are constantly moving/growing)
    this.waveGrid.clear();
    for (const wave of this.waves) {
      this.waveGrid.insert(wave.origin, wave);
    }
    
    // Rebuild star grid with active stars
    // Dormant galaxies form no new connections (issue #3)
    this.starGrid.clear();
    const activeStars = this.stars.filter(s =>
      s.isActive && s.activationTime !== null && !this.simLod.isDormant(s.galaxyIndex)
    );
    for (const star of activeStars) {
      this.starGrid.insert(star.position, star);
    }

    // Check for two-way handshake between active stars using spatial grid
    // Both stars must have had enough time for their signals to reach the other and return
    const currentTime = this.simTime;
    const checkedPairs = new Set<string>();
    
    for (const starA of activeStars) {
      // Only check nearby stars using spatial grid (much faster than O(n²))
      const nearbyStars = this.starGrid.queryRadius(starA.position, this.maxConnectionDistance);

      for (const starB of nearbyStars) {
        if (starA === starB) continue;

        // Create consistent pair key using star IDs to avoid duplicate checks
        const minId = Math.min(starA.id, starB.id);
        const maxId = Math.max(starA.id, starB.id);
        const pairKey = `${minId}-${maxId}`;
        if (checkedPairs.has(pairKey)) continue;
        checkedPairs.add(pairKey);

        // Calculate distance between stars
        const distance = starA.position.distanceTo(starB.position);

        // Skip if too far apart
        if (distance > this.maxConnectionDistance) continue;
        
        // Calculate time needed for signal to travel to other star and back (2x distance)
        // using the view-scaled wave speed (issue #28) so handshake pacing
        // matches the visible wave front in both views.
        const timeForRoundTrip = (2 * distance) / this.scaledWaveSpeed;
        
        // Check if both stars have been active long enough
        if (starA.activationTime === null || starB.activationTime === null) continue;
        const starAActiveTime = currentTime - starA.activationTime;
        const starBActiveTime = currentTime - starB.activationTime;
        
        if (starAActiveTime >= timeForRoundTrip && starBActiveTime >= timeForRoundTrip) {
          this.createConnection(starA, starB);
        }
      }
    }

    // Apply dust obscuration using spatial grid (much faster than O(n×m))
    for (const star of this.stars) {
      // Dust clouds are static, so a dormant star's obscuration state
      // cannot change while it is skipped (issue #3)
      if (this.simLod.isDormant(star.galaxyIndex)) continue;
      // Only check nearby dust clouds using spatial grid
      const nearbyClouds = this.dustGrid.queryRadius(star.position, this.settings.dustCloudMinRadius + this.settings.dustCloudRadiusRange);
      let isObscured = false;
      for (const cloud of nearbyClouds) {
        const dx = star.position.x - cloud.position.x;
        const dz = star.position.z - cloud.position.z;
        const dist = Math.sqrt(dx * dx + dz * dz);
        if (dist <= cloud.radius) {
          isObscured = true;
          break;
        }
      }
      star.applyDustObscuration(isObscured, false);
    }
  }

  addWave(wave: RadioWave) {
    this.waves.push(wave);
    this.scene.add(wave.line);
    this.scene.add(wave.mesh);
    wave.setVisible(this.showWaves);
  }

  /**
   * Sim-LOD catch-up: enqueue all stars of a galaxy that returned to view
   * with a time debt (issue #3). One O(stars) pass per returning galaxy —
   * rare, and the work itself is budgeted per frame in processCatchUp.
   */
  private queueCatchUp(galaxyIndex: number, debt: number): void {
    for (const star of this.stars) {
      if (star.galaxyIndex === galaxyIndex) {
        this.catchUpQueue.push({ star, debt });
      }
    }
  }

  /** Drain the catch-up queue within a fixed per-frame time budget. */
  private processCatchUp(): void {
    if (this.catchUpQueue.length === 0) return;
    const start = performance.now();
    while (this.catchUpQueue.length > 0 && performance.now() - start < CATCH_UP_BUDGET_MS) {
      const entry = this.catchUpQueue.pop();
      if (!entry) break;
      this.catchUpStar(entry.star, entry.debt);
    }
  }

  /**
   * Advance one star's state over its accumulated time debt without
   * per-frame stepping. All of the star's per-frame processes are
   * memoryless chance events, so each is replaced by one Bernoulli draw
   * with the equivalent cumulative probability — statistically identical
   * to having simulated every missed frame. Path-dependent structures
   * (waves, connections) are intentionally not reconstructed: the network
   * grows live from the repaid state.
   */
  private catchUpStar(star: Star, debt: number): void {
    // The star may have died and been removed from the scene after its
    // catch-up entry was queued; skip disposed stars.
    if (!star.mesh.parent) return;
    star.age += debt;
    star.refreshAgingVisual();

    if (!star.isAlive()) {
      // The star crossed its lifetime during the debt. star.update would
      // have checked for a supernova once per missed frame.
      const missedFrames = debt / NOMINAL_STEP_SECONDS;
      if (random() < 1 - Math.pow(1 - this.settings.activationChance, missedFrames)) {
        star.isGoingSupernova = true;
      }
      return; // the death scan below removes the star and its connections
    }

    if (!star.isActive) {
      if (!star.hasDormantPlanet && star.canSupportLife && star.isOutsideCentralBulge()) {
        // P(activate) = 1 - (1 - chance*dt)^(debt/dt) ≈ 1 - exp(-chance*debt)
        if (random() < 1 - Math.exp(-this.settings.activationChance * debt)) {
          // Activation happened somewhere during the debt, so activationTime
          // (sim-clock, issue #37) lands within it; round-trip handshake
          // timings stay plausible.
          star.activate(this.simTime - random() * debt);
        }
      }
    } else if (random() < 1 - Math.exp(-this.settings.deactivationChance * debt)) {
      star.deactivate();
    }
    // Emission timers restart fresh: waves emitted during the debt would
    // have expired long ago, so reconstructing them adds nothing.
  }

  createConnection(starA: Star, starB: Star) {
    // Check if connection already exists using star IDs
    const existingConnection = this.connections.some(c =>
      (c.star1.id === starA.id && c.star2.id === starB.id) ||
      (c.star1.id === starB.id && c.star2.id === starA.id)
    );
    if (existingConnection) return;

    // Check distance limit from settings
    const distance = starA.position.distanceTo(starB.position);
    if (distance > this.maxConnectionDistance) return;

    // Check if either star is inside a dust cloud
    if (this.isStarInDustCloud(starA) || this.isStarInDustCloud(starB)) return;

    // Check if connection would pass through a dust cloud
    if (this.isBlockedByDust(starA.position, starB.position)) return;

    const conn = new Connection(starA, starB);
    this.connections.push(conn);
    this.scene.add(conn.line);
  }

  /**
   * Check if a star is inside a dust cloud
   */
  private isStarInDustCloud(star: Star): boolean {
    for (const cloud of this.dustClouds) {
      const distance = star.position.distanceTo(cloud.position);
      if (distance < cloud.radius) return true;
    }
    return false;
  }

  /**
   * Check if a line segment between two points passes through any dust cloud
   */
  private isBlockedByDust(pointA: Vector3, pointB: Vector3): boolean {
    const direction = new Vector3().subVectors(pointB, pointA);
    const length = direction.length();
    direction.normalize();
    
    for (const cloud of this.dustClouds) {
      // Check if line segment intersects with dust cloud sphere
      const toCloud = new Vector3().subVectors(cloud.position, pointA);
      const projectionLength = toCloud.dot(direction);
      
      // If projection is outside the segment, skip
      if (projectionLength < 0 || projectionLength > length) continue;
      
      // Find closest point on line segment to cloud center
      const closestPoint = new Vector3().copy(pointA).addScaledVector(direction, projectionLength);
      const distanceToCloud = closestPoint.distanceTo(cloud.position);
      
      // If line passes through cloud sphere, connection is blocked
      if (distanceToCloud < cloud.radius) return true;
    }
    
    return false;
  }

  getStats() {
    // Activity totals (civs/waves/connections) cover only live (non-dormant)
    // galaxies, so the HUD reflects what is actually visible/simulating;
    // starCount stays the full catalog size and the LOD row separately counts
    // dormant galaxies (issue #48).
    const isLive = (galaxyIndex: number) => !this.simLod.isDormant(galaxyIndex);
    const activeStars = this.stars.filter(s => s.isActive && isLive(s.galaxyIndex)).length;
    return {
      starCount: this.stars.length,
      activeStars,
      waveCount: this.waves.filter(w => isLive(w.star.galaxyIndex)).length,
      connectionCount: this.connections.filter(c => isLive(c.star1.galaxyIndex)).length,
      pausedGalaxies: this.simLod.pausedCount(),
    };
  }

  get radioWaves() {
    return this.waves;
  }

  /**
   * Radius of the first active galaxy (the camera preset's reference).
   * Returns the catalog MW radius before initializeGalaxy has run.
   */
  get referenceRadius(): number {
    // Fallback for the boot window before initializeGalaxy: derive from the
    // same mapper (MW first) instead of duplicating the curated radius.
    return this.activeGalaxyConfigs[0]?.radius ??
      buildCatalogGalaxyConfigs(this.settings.maxStars)[0].radius;
  }

  /**
   * Rendering-only cull of connection lines too small to distinguish on
   * screen (issue #19). Called from the render loop every frame — including
   * while the simulation is paused — so visibility always tracks the camera.
   */
  updateConnectionLod(camera: PerspectiveCamera): void {
    updateConnectionVisibility(this.connections, camera, this.settings.connectionPixelThreshold);
  }

  /**
   * Remove and dispose all scene objects owned by this manager. Call on the
   * outgoing instance before replacing it (see main.ts resetSimulation).
   */
  reset() {
    this.clearSceneObjects();
  }

  private clearSceneObjects() {
    // Dispose arm glows
    for (const armGlow of this.armGlows) {
      armGlow.dispose(this.scene);
    }
    this.armGlows = [];
    
    // Properly dispose of all Three.js resources to prevent memory leaks
    for (const star of this.stars) {
      if (star.mesh) {
        star.mesh.geometry.dispose();
        (star.mesh.material as THREE.Material).dispose();
        if (star.mesh.parent) this.scene.remove(star.mesh);
      }
    }
    for (const wave of this.waves) {
      wave.dispose(this.scene);
    }
    for (const conn of this.connections) {
      if (conn.line) {
        conn.line.geometry.dispose();
        (conn.line.material as THREE.Material).dispose();
        if (conn.line.parent) this.scene.remove(conn.line);
      }
    }
    for (const cloud of this.dustClouds) {
      if (cloud.mesh) {
        cloud.mesh.geometry.dispose();
        (cloud.mesh.material as THREE.Material).dispose();
        if (cloud.mesh.parent) this.scene.remove(cloud.mesh);
      }
    }
    this.stars = [];
    this.waves = [];
    this.connections = [];
    this.dustClouds = [];
    this.waveGrid.clear();
    this.dustGrid.clear();
    this.starGrid.clear();
  }

  /**
   * Snapshot of the generated galaxies (center + radius) for visual layers.
   */
  getGalaxies(): Array<{ center: Vector3; radius: number }> {
    return this.lastGalaxies.map(g => ({ center: g.center.clone(), radius: g.radius }));
  }

  /**
   * Return a sample position along a given galaxy arm.
   * galaxyIndex: index into lastGalaxies (0 = first galaxy)
   * armIndex: which arm (0..arms-1)
   * t: fraction along arm (0..1)
   */
  getArmPosition(galaxyIndex: number = 0, armIndex: number = 0, t: number = 0.5) {
    const g = this.lastGalaxies && this.lastGalaxies[galaxyIndex];
    if (!g) return null;
    const r = Math.max(0, Math.min(1, t)) * g.radius;
    const baseAngle = (armIndex % g.arms) / g.arms * Math.PI * 2;
    // Use per-galaxy config if available, otherwise fall back to global settings
    const twist = g.config?.armCurveFactor ?? this.settings.armCurveFactor;
    const angle = baseAngle + twist * (r / g.radius);
    const perp = 0; // center line of arm
    const x = g.center.x + Math.cos(angle) * r - Math.sin(angle) * perp;
    const z = g.center.z + Math.sin(angle) * r + Math.cos(angle) * perp;
    const y = g.center.y;
    return new Vector3(x, y, z);
  }
}

export default NetworkManager;
