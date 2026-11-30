import * as THREE from 'three';
import { SimulationSettings } from './settings';

/**
 * Represents a star system with planets
 */
export class Star {
  static nextId: number = 0;
  id: number;
  position: THREE.Vector3;
  galaxyCenter: THREE.Vector3; // Center of this star's galaxy
  color: THREE.Color;
  baseColor: THREE.Color; // Original color before dust obscuration
  mesh: THREE.Mesh;
  age: number;
  lifetime: number;
  hasDormantPlanet: boolean; // Track if star went dormant
  isActive: boolean;
  activationTime: number | null;
  emissionTimer: number;
  emissionInterval: number;
  isEmitting: boolean;
  canSupportLife: boolean; // 70% of stars can support life
  isGoingSupernova: boolean; // Flag for supernova event
  isObscured: boolean; // Currently in dust cloud
  galaxyIndex: number; // Index into NetworkManager.lastGalaxies (for sim-level LOD)
  settings: SimulationSettings;
  // Distance (world units) beyond which a civilization can thrive; per-galaxy
  // override for the catalog view, falls back to settings.minDistanceFromCenter
  private minLifeDistance: number;
  // Per-galaxy star size multiplier (issue #24); 1 keeps procedural size.
  // Combined with the active-state multiplier in activate/deactivate.
  private baseScale: number;

  constructor(position: THREE.Vector3, galaxyCenter: THREE.Vector3 = new THREE.Vector3(0, 0, 0), colorProfile: 'middle-aged' | 'young' | 'old' = 'middle-aged', settings?: SimulationSettings, galaxyIndex: number = 0, minDistanceFromCenter?: number, starScale?: number) {
    this.id = Star.nextId++;
    this.position = position;
    this.galaxyCenter = galaxyCenter.clone();
    this.settings = settings || new SimulationSettings();
    this.galaxyIndex = galaxyIndex;
    this.minLifeDistance = minDistanceFromCenter ?? this.settings.minDistanceFromCenter;
    this.baseScale = starScale ?? 1;
    this.color = this.generateStarColor(colorProfile);
    this.baseColor = this.color.clone(); // Store original color
    this.mesh = this.createStarMesh();
    this.mesh.scale.setScalar(this.baseScale);
    this.age = 0;
    this.lifetime = this.settings.starMinLifetime + Math.random() * this.settings.starLifetimeRange;
    this.hasDormantPlanet = false;
    
    // Probability that star can support life
    this.canSupportLife = Math.random() > (1 - this.settings.starLifeSupportProbability);
    
    // Activation state
    this.isActive = false;
    this.activationTime = null;
    
    // Emission timing
    this.emissionTimer = Math.random() * this.settings.starEmissionIntervalRange;
    this.emissionInterval = Math.random() * this.settings.starEmissionIntervalRange + this.settings.starEmissionMinInterval;
    this.isEmitting = false;
    this.isGoingSupernova = false;
    this.isObscured = false;
  }

  private generateStarColor(colorProfile: 'middle-aged' | 'young' | 'old' = 'middle-aged'): THREE.Color {
    // Realistic spectral type distribution based on H-R diagram
    const rand = Math.random();
    
    // Adjust distribution based on galaxy age
    if (colorProfile === 'old') {
      // Old galaxy: More red/orange stars (60% red, 25% orange, 15% others)
      if (rand < 0.60) {
        return new THREE.Color().setHSL(0.0 + Math.random() * 0.05, 1.0, 0.4); // M-type red
      } else if (rand < 0.85) {
        return new THREE.Color().setHSL(0.05 + Math.random() * 0.08, 0.9, 0.5); // K-type orange
      } else if (rand < 0.95) {
        return new THREE.Color().setHSL(0.13 + Math.random() * 0.05, 0.8, 0.65); // G-type yellow
      } else {
        return new THREE.Color().setHSL(0.15 + Math.random() * 0.05, 0.5, 0.8); // F-type
      }
    } else if (colorProfile === 'young') {
      // Young galaxy: More blue/white stars (30% red, 20% orange, 30% yellow-white, 20% blue-white)
      if (rand < 0.30) {
        return new THREE.Color().setHSL(0.0 + Math.random() * 0.05, 1.0, 0.4); // M-type red
      } else if (rand < 0.50) {
        return new THREE.Color().setHSL(0.05 + Math.random() * 0.08, 0.9, 0.5); // K-type orange
      } else if (rand < 0.65) {
        return new THREE.Color().setHSL(0.13 + Math.random() * 0.05, 0.8, 0.65); // G-type yellow
      } else if (rand < 0.80) {
        return new THREE.Color().setHSL(0.15 + Math.random() * 0.05, 0.5, 0.8); // F-type yellow-white
      } else if (rand < 0.90) {
        return new THREE.Color().setHSL(0.55, 0.2, 0.95); // A-type white
      } else if (rand < 0.97) {
        return new THREE.Color().setHSL(0.58, 0.6, 0.85); // B-type blue-white
      } else {
        return new THREE.Color().setHSL(0.6 + Math.random() * 0.05, 0.9, 0.7); // O-type blue
      }
    } else {
      // Middle-aged galaxy: Standard distribution (76% red, 12% orange, 8% yellow, 4% others)
      if (rand < 0.76) {
        return new THREE.Color().setHSL(0.0 + Math.random() * 0.05, 1.0, 0.4); // M-type red
      } else if (rand < 0.88) {
        return new THREE.Color().setHSL(0.05 + Math.random() * 0.08, 0.9, 0.5); // K-type orange
      } else if (rand < 0.96) {
        return new THREE.Color().setHSL(0.13 + Math.random() * 0.05, 0.8, 0.65); // G-type yellow
      } else if (rand < 0.99) {
        return new THREE.Color().setHSL(0.15 + Math.random() * 0.05, 0.5, 0.8); // F-type
      } else if (rand < 0.996) {
        return new THREE.Color().setHSL(0.55, 0.2, 0.95); // A-type white
      } else if (rand < 0.999) {
        return new THREE.Color().setHSL(0.58, 0.6, 0.85); // B-type blue-white
      } else {
        return new THREE.Color().setHSL(0.6 + Math.random() * 0.05, 0.9, 0.7); // O-type blue
      }
    }
  }

  private createStarMesh(): THREE.Mesh {
    const geometry = new THREE.SphereGeometry(
      this.settings.starGeometryRadius, 
      this.settings.starGeometrySegments, 
      this.settings.starGeometrySegments
    );
    const material = new THREE.MeshBasicMaterial({ 
      color: this.color,
      transparent: true,
      opacity: this.settings.clearOpacity
    });
    const mesh = new THREE.Mesh(geometry, material);
    mesh.position.copy(this.position);
    
    // No light by default - only add when star becomes active for performance
    
    return mesh;
  }

  /**
   * Add a point light to make active stars glow brightly
   */
  addLight(): void {
    // Only add if not already present
    if (this.mesh.children.length === 0) {
      const light = new THREE.PointLight(
        this.baseColor, 
        this.settings.activeStarLightIntensity, 
        10
      );
      this.mesh.add(light);
    }
  }

  /**
   * Remove point light to save performance when star goes dormant
   */
  removeLight(): void {
    if (this.mesh.children.length > 0) {
      const light = this.mesh.children[0];
      this.mesh.remove(light);
      (light as THREE.PointLight).dispose();
    }
  }

  update(deltaTime: number, simTime: number): void {
    this.age += deltaTime;

    // Check for supernova at end of life (only 0.05% of stars go supernova)
    if (this.age >= this.lifetime && !this.isGoingSupernova) {
      if (Math.random() < this.settings.activationChance) {
        this.isGoingSupernova = true;
        return;
      }
    }

    // Visual indication of aging
    this.refreshAgingVisual();

    // Check civilization emergence
    if (!this.isActive && !this.hasDormantPlanet && this.canSupportLife) {
      if (this.isOutsideCentralBulge() && Math.random() < this.settings.activationChance * deltaTime) {
        // Sim-clock timestamp (issue #37): activation must pause with the
        // sim, or handshake timings measured against it drift.
        this.activate(simTime);
      }
    } else if (this.isActive) {
      // Check for dormancy
      if (Math.random() < this.settings.deactivationChance * deltaTime) {
        this.deactivate();
      }

      // Update emission timer for active stars
      this.emissionTimer -= deltaTime;
      if (this.emissionTimer <= 0) {
        if (this.isOutsideCentralBulge()) {
          this.isEmitting = true;
        }
        this.emissionTimer = this.emissionInterval;
      }
    }
  }

  /**
   * Transition a star to an active civilization, with all visual side
   * effects. Shared by the per-frame update and sim-LOD catch-up, so both
   * paths produce identical state.
   */
  activate(activationTimestamp: number): void {
    this.isActive = true;
    this.activationTime = activationTimestamp;
    this.emissionTimer = 0; // Emit first wave immediately

    // Make active stars larger and add bright light
    this.mesh.scale.setScalar(this.baseScale * this.settings.activeStarScale);
    this.addLight(); // Create light only when active

    // Brighten color for active stars
    const material = this.mesh.material as THREE.MeshBasicMaterial;
    material.color = this.baseColor.clone().multiplyScalar(this.settings.activeStarColorMultiplier);
  }

  /**
   * Transition an active star to a dormant planet, with all visual side
   * effects. Shared by the per-frame update and sim-LOD catch-up.
   */
  deactivate(): void {
    this.isActive = false;
    this.isEmitting = false;
    this.activationTime = null;
    this.hasDormantPlanet = true;

    // Reset scale and remove light
    this.mesh.scale.setScalar(this.baseScale);
    this.removeLight();

    // Reset color to normal
    const material = this.mesh.material as THREE.MeshBasicMaterial;
    material.color.copy(this.baseColor);
  }

  /** Apply the aging fade to the star's material based on current age. */
  refreshAgingVisual(): void {
    const lifeFraction = this.age / this.lifetime;
    if (lifeFraction > this.settings.starAgingThreshold) {
      const fadeFactor = 1 - (lifeFraction - this.settings.starAgingThreshold) * this.settings.starAgingFadeFactor;
      (this.mesh.material as THREE.MeshBasicMaterial).opacity = Math.max(this.settings.starMinAgingOpacity, fadeFactor * this.settings.clearOpacity);
    }
  }

  /** Central-bulge stars never activate or emit (too much radiation). */
  isOutsideCentralBulge(): boolean {
    const dx = this.position.x - this.galaxyCenter.x;
    const dz = this.position.z - this.galaxyCenter.z;
    return Math.sqrt(dx * dx + dz * dz) >= this.minLifeDistance;
  }
  
  consumeEmission(): boolean {
    const wasEmitting = this.isEmitting;
    this.isEmitting = false;
    return wasEmitting;
  }
  
  isAlive(): boolean {
    return this.age < this.lifetime;
  }

  applyDustObscuration(insideCloud: boolean, behindCloud: boolean = false): void {
    const obscured = insideCloud || behindCloud;
    if (obscured === this.isObscured) return;
    
    this.isObscured = obscured;
    const material = this.mesh.material as THREE.MeshBasicMaterial;
    const light = this.mesh.children[0] as THREE.PointLight | undefined;
    
    if (behindCloud) {
      // Star is behind cloud from camera: make almost invisible
      material.opacity = this.settings.behindCloudOpacity;
      const dimmedColor = this.baseColor.clone().multiplyScalar(0.1);
      dimmedColor.r = Math.min(1, dimmedColor.r * 2.0);
      material.color.copy(dimmedColor);
      if (light) light.intensity = this.settings.behindCloudLightIntensity;
    } else if (insideCloud) {
      // Star is inside cloud: significantly dimmed
      material.opacity = this.settings.insideCloudOpacity;
      const dimmedColor = this.baseColor.clone().multiplyScalar(0.3);
      dimmedColor.r = Math.min(1, dimmedColor.r * 1.5);
      material.color.copy(dimmedColor);
      if (light) light.intensity = this.settings.insideCloudLightIntensity;
    } else {
      // Restore original appearance
      material.opacity = this.settings.clearOpacity;
      // Restore appropriate color based on active state
      if (this.isActive) {
        material.color = this.baseColor.clone().multiplyScalar(this.settings.activeStarColorMultiplier);
      } else {
        material.color.copy(this.baseColor);
      }
      if (light) light.intensity = this.settings.activeStarLightIntensity;
    }
  }
}

// Shared unit-sphere geometry for all radio-wave shells; never disposed
// per wave. The shell is the 3D wave front: radio waves expand spherically,
// so stars above/below the galaxy plane are reached too.
let waveSphereGeometry: THREE.SphereGeometry | null = null;
// Shell opacity relative to the ring's waveOpacity setting; kept low so
// overlapping additive shells do not blow out.
const WAVE_SHELL_OPACITY_FACTOR = 0.2;
// Ring opacity relative to the waveOpacity setting; lower than the shell's
// base so the thin bright ring line does not dominate the bubbles.
const RING_OPACITY_FACTOR = 0.75;

/**
 * Represents an expanding radio wave from a star
 */
export class RadioWave {
  star: Star;
  origin: THREE.Vector3;
  radius: number;
  maxRadius: number;
  speed: number;
  line: THREE.Line;
  mesh: THREE.Mesh;
  isActive: boolean;
  settings: SimulationSettings;

  constructor(
    star: Star,
    settings?: SimulationSettings,
    galaxyRotation?: { x: number; y: number; z: number },
    maxRadius?: number,
    speed?: number
  ) {
    this.star = star;
    this.origin = star.position.clone();
    this.radius = 0;
    this.settings = settings || new SimulationSettings();
    // A wave can only ever connect stars within maxConnectionDistance
    // (updateConnections skips anything farther), so expanding beyond it is
    // invisible in gameplay; callers pass the clamped value.
    this.maxRadius = maxRadius ?? this.settings.waveMaxRadius;
    // Speed is the view-scaled wave speed (issue #28); default keeps the
    // procedural view reading settings.waveSpeed directly.
    this.speed = speed ?? this.settings.waveSpeed;
    this.isActive = true;
    this.line = this.createWaveLine(galaxyRotation);
    this.mesh = this.createWaveSphere();
  }

  private createWaveLine(galaxyRotation?: { x: number; y: number; z: number }): THREE.Line {
    // Create circle geometry with just the outer edge
    const segments = this.settings.waveSegments;
    const points: THREE.Vector3[] = [];

    for (let i = 0; i <= segments; i++) {
      const theta = (i / segments) * Math.PI * 2;
      points.push(new THREE.Vector3(
        Math.cos(theta),
        0,
        Math.sin(theta)
      ));
    }

    const geometry = new THREE.BufferGeometry().setFromPoints(points);
    const material = new THREE.LineBasicMaterial({
      color: this.settings.waveColor,
      transparent: true,
      opacity: this.settings.waveOpacity * RING_OPACITY_FACTOR
    });
    const line = new THREE.Line(geometry, material);
    line.position.copy(this.origin);
    // The ring is the wave front's equator in the galaxy's disk plane, so a
    // tilted galaxy shows circular rings when viewed face-on.
    if (galaxyRotation) {
      line.rotation.set(galaxyRotation.x, galaxyRotation.y, galaxyRotation.z);
    }
    return line;
  }

  private createWaveSphere(): THREE.Mesh {
    if (!waveSphereGeometry) {
      waveSphereGeometry = new THREE.SphereGeometry(1, 24, 16);
    }
    const material = new THREE.MeshBasicMaterial({
      color: this.settings.waveColor,
      transparent: true,
      opacity: this.settings.waveOpacity * WAVE_SHELL_OPACITY_FACTOR,
      blending: THREE.AdditiveBlending,
      depthWrite: false, // translucent shells must not occlude each other or stars
      side: THREE.DoubleSide
    });
    const mesh = new THREE.Mesh(waveSphereGeometry, material);
    mesh.position.copy(this.origin);
    return mesh;
  }

  /** Visibility of the whole wave (ring + shell), for the waves toggle. */
  setVisible(visible: boolean): void {
    this.line.visible = visible;
    this.mesh.visible = visible;
  }

  /** Remove from the scene and dispose per-wave resources (ring geometry and both materials; the sphere geometry is shared). */
  dispose(scene: THREE.Scene): void {
    this.line.geometry.dispose();
    (this.line.material as THREE.Material).dispose();
    if (this.line.parent) scene.remove(this.line);
    (this.mesh.material as THREE.Material).dispose();
    if (this.mesh.parent) scene.remove(this.mesh);
  }

  update(deltaTime: number): void {
    this.radius += this.speed * deltaTime;

    if (this.radius >= this.maxRadius) {
      this.isActive = false;
      return;
    }

    // Update ring and shell scale
    this.line.scale.set(this.radius, 1, this.radius);
    this.mesh.scale.setScalar(this.radius);

    // Fade out as it expands
    const fade = 1 - this.radius / this.maxRadius;
    const lineMaterial = this.line.material as THREE.LineBasicMaterial;
    lineMaterial.opacity = this.settings.waveOpacity * RING_OPACITY_FACTOR * fade;
    const shellMaterial = this.mesh.material as THREE.MeshBasicMaterial;
    shellMaterial.opacity = this.settings.waveOpacity * WAVE_SHELL_OPACITY_FACTOR * fade;
  }
}

/**
 * Connection between two star systems
 */
export class Connection {
  star1: Star;
  star2: Star;
  line: THREE.Line;

  constructor(star1: Star, star2: Star) {
    this.star1 = star1;
    this.star2 = star2;
    this.line = this.createLine();
  }

  private createLine(): THREE.Line {
    const points = [this.star1.position, this.star2.position];
    const geometry = new THREE.BufferGeometry().setFromPoints(points);
    const material = new THREE.LineBasicMaterial({
      color: 0x00ff00,
      transparent: true,
      opacity: 0.6,
      linewidth: 2
    });
    return new THREE.Line(geometry, material);
  }
}

/**
 * Interstellar dust cloud that blocks communication
 */
// Visual-only morphology options (issue #34): stretch along the local
// spiral-arm direction, squeeze perpendicular to it, thin vertically, and
// a lower opacity. Blocking mechanics keep using the isotropic `radius`
// sphere, per the issue's visual-only scope.
export interface DustCloudMorphologyOptions {
  armTangent?: THREE.Vector3;
  armStretch?: number;
  perpSqueeze?: number;
  verticalSquash?: number;
  opacity?: number;
}

export class DustCloud {
  position: THREE.Vector3;
  radius: number;
  mesh: THREE.Mesh;

  constructor(position: THREE.Vector3, radius: number, options?: DustCloudMorphologyOptions) {
    this.position = position;
    this.radius = radius;
    this.mesh = this.createMesh(options);
  }

  private createMesh(options?: DustCloudMorphologyOptions): THREE.Mesh {
    // Create irregular, lumpy cloud shape
    const geometry = new THREE.SphereGeometry(this.radius, 8, 8);

    // Distort vertices for irregular appearance
    const positions = geometry.attributes.position;
    for (let i = 0; i < positions.count; i++) {
      const vertex = new THREE.Vector3(
        positions.getX(i),
        positions.getY(i),
        positions.getZ(i)
      );
      const noise = 0.3 + Math.random() * 0.4; // Random size variation per vertex
      vertex.multiplyScalar(noise);

      // Issue #34: without a tangent the cloud stays isotropic (previous
      // behavior); with one, stretch along the arm, squeeze perpendicular
      // and thin vertically.
      if (options?.armTangent) {
        const tangent = options.armTangent.clone().normalize();
        // In-plane perpendicular to the arm. A galaxy rotation can make the
        // world tangent parallel to up; fall back to a fixed axis so the
        // basis stays non-degenerate.
        const perp = new THREE.Vector3(0, 1, 0).cross(tangent);
        if (perp.lengthSq() < 1e-6) perp.set(1, 0, 0);
        perp.normalize();
        const vertical = new THREE.Vector3().crossVectors(tangent, perp);
        const stretched = new THREE.Vector3()
          .addScaledVector(tangent, vertex.x * (options.armStretch ?? 1))
          .addScaledVector(perp, vertex.y * (options.perpSqueeze ?? 1))
          .addScaledVector(vertical, vertex.z * (options.verticalSquash ?? 1));
        vertex.copy(stretched);
      }
      positions.setXYZ(i, vertex.x, vertex.y, vertex.z);
    }
    geometry.computeVertexNormals();

    const material = new THREE.MeshBasicMaterial({
      color: 0x3a2810,
      transparent: true,
      // Issue #34: 0.4 so arms stay readable through the clouds.
      opacity: options?.opacity ?? 0.6,
      fog: true
    });
    const mesh = new THREE.Mesh(geometry, material);
    mesh.position.copy(this.position);
    return mesh;
  }

  /**
   * Check if a line segment intersects this dust cloud
   */
  intersectsLine(start: THREE.Vector3, end: THREE.Vector3): boolean {
    // Vector from start to end
    const d = new THREE.Vector3().subVectors(end, start);
    const f = new THREE.Vector3().subVectors(start, this.position);
    
    const a = d.dot(d);
    const b = 2 * f.dot(d);
    const c = f.dot(f) - this.radius * this.radius;
    
    let discriminant = b * b - 4 * a * c;
    
    if (discriminant < 0) {
      return false; // No intersection
    }
    
    discriminant = Math.sqrt(discriminant);
    const t1 = (-b - discriminant) / (2 * a);
    const t2 = (-b + discriminant) / (2 * a);
    
    // Check if intersection is within the line segment
    return (t1 >= 0 && t1 <= 1) || (t2 >= 0 && t2 <= 1) || (t1 < 0 && t2 > 1);
  }  
  /**
   * Check if a ray from camera intersects this dust cloud before reaching the star
   */
  intersectsRay(rayOrigin: THREE.Vector3, rayDirection: THREE.Vector3, maxDistance: number): boolean {
    // Ray-sphere intersection test
    const toCloud = this.position.clone().sub(rayOrigin);
    const projection = toCloud.dot(rayDirection);
    
    // Cloud is behind ray origin
    if (projection < 0) return false;
    
    // Cloud is beyond the target star
    if (projection > maxDistance) return false;
    
    // Check perpendicular distance from ray to cloud center
    const closestPoint = rayOrigin.clone().add(rayDirection.clone().multiplyScalar(projection));
    const distance = closestPoint.distanceTo(this.position);
    
    return distance <= this.radius;
  }}
