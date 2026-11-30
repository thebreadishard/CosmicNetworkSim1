import { describe, it, expect } from 'vitest';
import * as THREE from 'three';
import { DustCloud } from '../../src/entities';

// Issue #34: rendering-only cloud morphology. Blocking mechanics keep the
// isotropic radius; these tests pin the visual changes.

describe('DustCloud morphology (issue #34)', () => {
  it('stretches along the arm tangent and thins vertically', () => {
    const cloud = new DustCloud(new THREE.Vector3(), 10, {
      armTangent: new THREE.Vector3(0, 0, 1),
      armStretch: 2,
      verticalSquash: 0.5,
    });
    cloud.mesh.geometry.computeBoundingBox();
    const box = cloud.mesh.geometry.boundingBox!;
    const extent = (axis: 'x' | 'y' | 'z') => box.max[axis] - box.min[axis];
    // Along-arm extent clearly dominates the in-plane perpendicular extent.
    expect(extent('z')).toBeGreaterThan(extent('x') * 1.5);
    // Vertical layer thinner than in-plane extents.
    expect(extent('y')).toBeLessThan(extent('x'));
  });

  it('stays isotropic without an arm tangent', () => {
    const cloud = new DustCloud(new THREE.Vector3(), 10);
    cloud.mesh.geometry.computeBoundingBox();
    const box = cloud.mesh.geometry.boundingBox!;
    const extent = (axis: 'x' | 'y' | 'z') => box.max[axis] - box.min[axis];
    // Per-vertex noise makes extents differ slightly; within 30% of each other.
    const min = Math.min(extent('x'), extent('y'), extent('z'));
    const max = Math.max(extent('x'), extent('y'), extent('z'));
    expect(max / min).toBeLessThan(1.3);
  });

  it('uses the lowered arm opacity, default 0.6 without options', () => {
    const stretched = new DustCloud(new THREE.Vector3(), 10, { opacity: 0.4 });
    const plain = new DustCloud(new THREE.Vector3(), 10);
    expect((stretched.mesh.material as THREE.MeshBasicMaterial).opacity).toBe(0.4);
    expect((plain.mesh.material as THREE.MeshBasicMaterial).opacity).toBe(0.6);
  });

  it('keeps the isotropic blocking radius untouched', () => {
    const cloud = new DustCloud(new THREE.Vector3(), 10, {
      armTangent: new THREE.Vector3(0, 0, 1),
      armStretch: 2,
    });
    // Chords parallel to the arm at fixed distances from the center:
    // blocking remains the radius-10 sphere, per the visual-only scope.
    // A chord at distance 12 lies inside the stretched visual lobe but
    // must still not intersect mechanically.
    expect(cloud.intersectsLine(new THREE.Vector3(12, 0, -20), new THREE.Vector3(12, 0, 20))).toBe(false);
    expect(cloud.intersectsLine(new THREE.Vector3(8, 0, -20), new THREE.Vector3(8, 0, 20))).toBe(true);
  });
});
