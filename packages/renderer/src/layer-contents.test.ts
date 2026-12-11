// SPDX-License-Identifier: PolyForm-Noncommercial-1.0.0. Copyright Simone Recchia. Free for noncommercial use;
// commercial use needs a license from the owner: https://github.com/SimoneRecchia/VibeGlobe/blob/main/COMMERCIAL.md
import { describe, expect, it } from 'vitest';
import { rises, type BatchContents } from './layer-contents.js';

const polygons = (heights: number[], uniform?: number): BatchContents => ({
  kind: 'polygon',
  count: heights.length,
  attributes: new Map([['heightMeters', Float64Array.from(heights)]]),
  uniforms: new Map(uniform === undefined ? [] : [['heightMeters', Float64Array.of(uniform)]]),
  strings: new Map(),
  geometry: new Map(),
});

describe('polygon batches that rise (KB-285)', () => {
  it('rises only where a height is not 0: a layer writes every channel, so the attribute alone says nothing', () => {
    expect(rises(polygons([0, 0, 0]))).toBe(false);
    expect(rises(polygons([0, 12, 0]))).toBe(true);
    expect(rises(polygons([0, 0], 3))).toBe(true);
  });
});
