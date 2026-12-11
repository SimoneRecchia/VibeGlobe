// SPDX-License-Identifier: PolyForm-Noncommercial-1.0.0. Copyright Simone Recchia. Free for noncommercial use;
// commercial use needs a license from the owner: https://github.com/SimoneRecchia/VibeGlobe/blob/main/COMMERCIAL.md
import { describe, expect, it } from 'vitest';
import { TileGrounds } from './drape.js';

describe('draping on the terrain (F452)', () => {
  it('samples no terrain while the relief is flat, and drapes again once it rises (KB-282)', () => {
    let samples = 0;
    let statsReads = 0;
    const camera = { reliefFactor: 0 };
    const grounds = new TileGrounds({
      camera,
      elevationAt: (_position, out) => {
        samples++;
        return Object.assign(out ?? { level: 0, noData: false }, { heightMeters: 120 });
      },
      terrainStats: () => {
        statsReads++;
        return { uploads: 3 };
      },
    });
    const tile = { z: 8, x: 134, y: 92 };
    const xy = Float32Array.of(0, 0, 4096, 4096);

    grounds.frame();
    expect(grounds.active).toBe(false);
    expect(Array.from(grounds.heights(tile, xy, new Float32Array(2)))).toEqual([0, 0]);
    expect(samples).toBe(0);
    const flatVersion = grounds.version;

    camera.reliefFactor = 0.4;
    grounds.frame();
    expect(grounds.active).toBe(true);
    expect(grounds.version).not.toBe(flatVersion);
    expect(Array.from(grounds.heights(tile, xy, new Float32Array(2)))).toEqual([120, 120]);
    expect(samples).toBe(2);
    // The terrain's counters, which walk its every tile, are read once a frame however many meshes are draped.
    expect(statsReads).toBe(1);
  });
});
