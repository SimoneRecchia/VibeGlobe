// SPDX-License-Identifier: PolyForm-Noncommercial-1.0.0. Copyright Simone Recchia. Free for noncommercial use;
// commercial use needs a license from the owner: https://github.com/SimoneRecchia/VibeGlobe/blob/main/COMMERCIAL.md
/**
 * Source areas as polygons (`@vibeglobe/core/coverage`, F618): the tile tests and per-pixel masks a source adapter
 * builds from a country's borders. The engine draws the masks the adapters give it and never needs these itself, so
 * they stay out of the main entry and load with the adapters that use them.
 * @packageDocumentation
 */
export { coverageArea, coverageTest } from './imagery/coverage-area.js';
export type {
  CoverageArea,
  CoverageTest,
  GeoJsonArea,
  KeyColor,
  PolygonDeg,
  RingDeg,
  TileMask,
} from './imagery/coverage-area.js';
