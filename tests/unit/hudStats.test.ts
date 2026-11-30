import { describe, it, expect } from 'vitest';

import * as THREE from 'three';

import { Star, RadioWave, Connection } from '../../src/entities';
import { NetworkManager } from '../../src/networkManager';
import { SimulationSettings } from '../../src/settings';
import type { SimLod } from '../../src/simLod';

// Issue #48: HUD activity totals must count only live (non-dormant) galaxies.
describe('getStats dormant-galaxy filter (issue #48)', () => {
  it('counts civs/waves/connections only from live galaxies, starCount stays total', () => {
    const nm = new NetworkManager(new THREE.Scene(), new SimulationSettings());

    const starLive = new Star(new THREE.Vector3(10, 0, 0), new THREE.Vector3(0, 0, 0), 'middle-aged', nm.settings, 0);
    const starDormant = new Star(new THREE.Vector3(1000, 0, 0), new THREE.Vector3(1000, 0, 0), 'middle-aged', nm.settings, 1);
    starLive.isActive = true;
    starDormant.isActive = true;
    nm.stars.push(starLive, starDormant);

    nm.waves.push(new RadioWave(starLive, nm.settings), new RadioWave(starDormant, nm.settings));
    nm.connections.push({ star1: starLive, star2: starLive } as Connection,
      { star1: starDormant, star2: starDormant } as Connection);

    // Galaxy 1 dormant (sim-LOD), galaxy 0 live.
    const simLod = (nm as unknown as { simLod: SimLod }).simLod;
    simLod.reset(2);
    (simLod as unknown as { states: Array<{ dormant: boolean }> }).states[1].dormant = true;

    const stats = nm.getStats();
    expect(stats.pausedGalaxies).toBe(1);
    expect(stats.starCount).toBe(2); // total, unfiltered
    expect(stats.activeStars).toBe(1);
    expect(stats.waveCount).toBe(1);
    expect(stats.connectionCount).toBe(1);
  });
});
