// SPDX-License-Identifier: PolyForm-Noncommercial-1.0.0. Copyright Simone Recchia. Free for noncommercial use;
// commercial use needs a license from the owner: https://github.com/SimoneRecchia/VibeGlobe/blob/main/COMMERCIAL.md
/**
 * Geodesics on the WGS84 ellipsoid (`@vibeglobe/core/geodesy`): inverse and direct problems, path lengths and polygon
 * areas, and rotations from heading, pitch and roll in a local east-north-up frame and back. The engine itself never
 * needs them, so they stay out of the main entry and load only with the code that uses them.
 * @packageDocumentation
 */
export { geodesicInverse } from './geodesy/geodesic-inverse.js';
export type { GeodesicInverseResult } from './geodesy/geodesic-inverse.js';
export { geodesicDirect } from './geodesy/geodesic-direct.js';
export type { GeodesicDirectResult } from './geodesy/geodesic-direct.js';
export { geodesicPathLengthMeters, geodesicPolygonArea } from './geodesy/geodesic-polygon.js';
export type { GeodesicPoint, GeodesicPolygonArea } from './geodesy/geodesic-polygon.js';
export {
  headingPitchRollToRotationDeg,
  headingPitchRollToRotationRad,
  rotationToHeadingPitchRollDeg,
  rotationToHeadingPitchRollRad,
} from './geodesy/enu.js';
export type { HeadingPitchRollDeg } from './geodesy/enu.js';
