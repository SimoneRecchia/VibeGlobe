// SPDX-License-Identifier: PolyForm-Noncommercial-1.0.0. Copyright Simone Recchia. Free for noncommercial use;
// commercial use needs a license from the owner: https://github.com/SimoneRecchia/VibeGlobe/blob/main/COMMERCIAL.md
/**
 * @packageDocumentation
 * VibeGlobe in one call: {@link createVibeGlobe} starts the globe in an element with the application's services, a
 * {@link TileService} (required), a {@link TerrainSource} and a {@link GeocoderService} (optional). The engine knows
 * no provider: any map, terrain or place search plugs in by implementing these interfaces (ADR 0186).
 * @module vibeglobe
 */
export { createVibeGlobe } from './create-vibe-globe.js';
export type { VibeGlobe, VibeGlobeOptions } from './create-vibe-globe.js';
export type { GeocoderResult, GeocoderService, Globe, TerrainSource, TileService } from '@vibeglobe/core';
