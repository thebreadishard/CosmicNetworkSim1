import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import * as THREE from 'three';
import { DustCloud } from '../../src/entities';

// Issue #34: rendering-only cloud morphology. Blocking mechanics keep the
// isotropic radius; these tests pin the visual changes. The mesh noise is
// Math.random-based, so tests stub it to a constant for determinism.

describe('DustCloud morphology (issue #34)', () => {
  let randomSpy: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    // Constant 0.5 -> uniform noise multiplier 0.5 on every vertex.
    randomSpy = vi.spyOn(Math, 'random').mockReturnValue(0.5);
  });

  afterEach(() => {
    randomSpy.mockRestore();
  });

  it('stretches along the arm tangent and squeezes perpendicular/vertical', () => {
    const cloud = new DustCloud(new THREE.Vector3(), 10, {
      armTangent: new THREE.Vector3(0, 0, 1),
      armStretch: 2,
      perpSqueeze: 0.85,
      verticalSquash: 0.5,
    });
    cloud.mesh.geometry.computeBoundingBox();
    const box = cloud.mesh.geometry.boundingBox!;
    const extent = (axis: 'x' | 'y' | 'z') => box.max[axis] - box.min[axis];
    // Deterministic (noise 0.5 on a radius-10 sphere: raw extents 10):
    // along-arm 10 * 2 = 20, perpendicular 10 * 0.85 = 8.5, vertical 5.
    expect(extent('z')).toBeCloseTo(20, 6);
    expect(extent('x')).toBeCloseTo(8.5, 6);
    expect(extent('y')).toBeCloseTo(5, 6);
  });

  it('stays isotropic without an arm tangent', () => {
    const cloud = new DustCloud(new THREE.Vector3(), 10);
    cloud.mesh.geometry.computeBoundingBox();
    const box = cloud.mesh.geometry.boundingBox!;
    const extent = (axis: 'x' | 'y' | 'z') => box.max[axis] - box.min[axis];
    // With the stubbed noise all extents are exactly 10.
    expect(extent('x')).toBeCloseTo(10, 6);
    expect(extent('y')).toBeCloseTo(10, 6);
    expect(extent('z')).toBeCloseTo(10, 6);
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
    // Chord along the perpendicular axis at along-arm offset z = 12: the
    // visual lobe reaches z ~14 (10 * 2 * 0.7), so a stretched-geometry
    // blocking test would intersect here — the radius-10 sphere must not.
    expect(cloud.intersectsLine(new THREE.Vector3(-20, 0, 12), new THREE.Vector3(20, 0, 12))).toBe(false);
    // Inside the sphere: must intersect.
    expect(cloud.intersectsLine(new THREE.Vector3(-20, 0, 8), new THREE.Vector3(20, 0, 8))).toBe(true);
  });
});
