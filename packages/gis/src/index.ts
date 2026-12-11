// SPDX-License-Identifier: PolyForm-Noncommercial-1.0.0. Copyright Simone Recchia. Free for noncommercial use;
// commercial use needs a license from the owner: https://github.com/SimoneRecchia/VibeGlobe/blob/main/COMMERCIAL.md
/**
 * @packageDocumentation
 * GIS utilities: coordinate parsing and formatting, reference-system transforms, geodesic measurement and view-state
 * serialization. Pure functions, usable without the engine's renderer or the ui package.
 * @module @vibeglobe/gis
 */
export { crsCodes, defineCrs, transformCoordinates } from './crs.js';
export type { CrsPoint } from './crs.js';
export { formatCoordinate } from './format.js';
export type { CoordinateFormat, CoordinateFormatOptions, LonLat } from './format.js';
export { parseCoordinate, parseCoordinateResult } from './parse.js';
export type { CoordinateParseError, CoordinateParseErrorCode, CoordinateParseResult } from './parse.js';
export { fromUtm, toUtm, utmBand, utmZone } from './utm.js';
export type { UtmCoordinate } from './utm.js';
export { formatArea, formatLength, measureArea, measureDistance, measurePathLength } from './measure.js';
export type { GeodesicMeasurement } from './measure.js';
export {
  normalizeViewState,
  viewStateOf,
  VIEW_URL_PARAMETER,
  viewStateFromFragment,
  viewStateFromJson,
  viewStateFromUrl,
  viewStateToFragment,
  viewStateToJson,
  viewStateToUrl,
} from './view-state.js';
export type { ViewMode, ViewState } from './view-state.js';
export { gridLines } from './grid-lines.js';
export type { GridLinesOptions } from './grid-lines.js';
