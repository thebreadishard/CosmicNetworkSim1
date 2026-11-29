import * as THREE from 'three';
import { Connection } from './entities';

// A hidden line only returns once it is 25% larger than the threshold, so a
// line hovering around the threshold does not flicker on and off.
const RESUME_HYSTERESIS = 1.25;

// Reused per-frame vectors to avoid allocations in the animation loop
const mid = new THREE.Vector3();
const cameraDir = new THREE.Vector3();

/**
 * Rendering-only LOD for connection lines (issue #19): hides a line while its
 * on-screen length is below `thresholdPx` pixels, using the same projection as
 * SimLod, so a zoomed-out scene shows no lines too small to distinguish.
 * Lines behind the camera count as visible. Pure rendering: no simulation
 * state is touched. Cost per frame is O(connections): one projection each,
 * no allocations.
 */
export function updateConnectionVisibility(
  connections: Connection[],
  camera: THREE.PerspectiveCamera,
  thresholdPx: number
): void {
  if (thresholdPx <= 0) {
    for (const conn of connections) {
      conn.line.visible = true;
    }
    return;
  }

  const halfFovTan = Math.tan(THREE.MathUtils.degToRad(camera.fov) / 2);
  const heightPx = window.innerHeight;
  camera.getWorldDirection(cameraDir);

  for (const conn of connections) {
    const worldLen = conn.star1.position.distanceTo(conn.star2.position);
    mid.addVectors(conn.star1.position, conn.star2.position).multiplyScalar(0.5);
    mid.sub(camera.position);
    const dist = mid.length();
    const onScreenLenPx = dist < 1e-3 || mid.dot(cameraDir) <= 0
      ? Infinity // behind the camera: treat as fully visible
      : worldLen * (heightPx / (2 * dist * halfFovTan));

    if (conn.line.visible) {
      if (onScreenLenPx < thresholdPx) {
        conn.line.visible = false;
      }
    } else if (onScreenLenPx > thresholdPx * RESUME_HYSTERESIS) {
      conn.line.visible = true;
    }
  }
}
