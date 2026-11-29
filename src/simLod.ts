import * as THREE from 'three';

export interface SimLodGalaxy {
  center: THREE.Vector3;
  radius: number;
}

export interface SimLodReturn {
  index: number;
  debt: number; // sim-time seconds accumulated while dormant
}

interface GalaxyLodState {
  dormant: boolean;
  debt: number;
}

// A dormant galaxy resumes only when it is 25% larger than the dormancy
// threshold, so a galaxy hovering around the threshold does not flip.
const RESUME_HYSTERESIS = 1.25;
// Catch-up work is capped per frame so zooming back in never hitches.
export const CATCH_UP_BUDGET_MS = 5;
// A debt beyond this is capped: the difference is unobservable anyway.
export const MAX_DEBT_SECONDS = 300;
// star.update() runs once per frame at ~60fps; missed-frame counts for
// per-frame chance processes are derived from this nominal step.
export const NOMINAL_STEP_SECONDS = 1 / 60;

// Reused per-frame vectors to avoid allocations in the animation loop
const toGalaxy = new THREE.Vector3();
const cameraDir = new THREE.Vector3();

/**
 * Sim-level LOD: tracks which galaxies are too small on screen to matter
 * and lets them accumulate a time debt instead of simulating. On return the
 * debt is repaid statistically by the NetworkManager (see catchUpStar).
 * Decision cost per frame is O(galaxies): one projection per galaxy.
 */
export class SimLod {
  private states: GalaxyLodState[] = [];
  // Reused across frames to avoid per-frame allocations; the caller must
  // consume the returns before the next update() call.
  private returned: SimLodReturn[] = [];

  reset(galaxyCount: number): void {
    this.states = Array.from({ length: galaxyCount }, () => ({ dormant: false, debt: 0 }));
  }

  /**
   * Per frame: update dormancy flags from on-screen galaxy size (same
   * projection as the galaxy glow layer) and accumulate debt for dormant
   * galaxies. Returns the galaxies that became active this frame, with the
   * debt they must repay.
   */
  update(
    galaxies: SimLodGalaxy[],
    camera: THREE.PerspectiveCamera,
    deltaTime: number,
    thresholdPx: number
  ): SimLodReturn[] {
    if (this.states.length !== galaxies.length) {
      this.reset(galaxies.length);
    }
    const returned = this.returned;
    returned.length = 0;
    // Threshold 0 disables the feature: everything simulates. Pending debt
    // is flushed as return events so statistical continuity is preserved.
    if (thresholdPx <= 0) {
      for (let i = 0; i < this.states.length; i++) {
        const state = this.states[i];
        if (state.dormant && state.debt > 0) {
          returned.push({ index: i, debt: state.debt });
        }
        state.dormant = false;
        state.debt = 0;
      }
      return returned;
    }

    const halfFovTan = Math.tan(THREE.MathUtils.degToRad(camera.fov) / 2);
    const heightPx = window.innerHeight;
    camera.getWorldDirection(cameraDir);

    for (let i = 0; i < galaxies.length; i++) {
      const state = this.states[i];
      const galaxy = galaxies[i];
      toGalaxy.subVectors(galaxy.center, camera.position);
      const dist = toGalaxy.length();
      const onScreenRadiusPx = dist < 1e-3 || toGalaxy.dot(cameraDir) <= 0
        ? Infinity // behind the camera: treat as fully visible
        : galaxy.radius * (heightPx / (2 * dist * halfFovTan));

      if (state.dormant) {
        if (onScreenRadiusPx > thresholdPx * RESUME_HYSTERESIS) {
          state.dormant = false;
          if (state.debt > 0) {
            returned.push({ index: i, debt: state.debt });
            state.debt = 0;
          }
        } else {
          state.debt = Math.min(state.debt + deltaTime, MAX_DEBT_SECONDS);
        }
      } else if (onScreenRadiusPx < thresholdPx) {
        state.dormant = true;
      }
    }
    return returned;
  }

  isDormant(galaxyIndex: number): boolean {
    return this.states[galaxyIndex]?.dormant ?? false;
  }

  pausedCount(): number {
    let count = 0;
    for (const state of this.states) {
      if (state.dormant) count++;
    }
    return count;
  }
}
