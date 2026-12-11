// SPDX-License-Identifier: PolyForm-Noncommercial-1.0.0. Copyright Simone Recchia. Free for noncommercial use;
// commercial use needs a license from the owner: https://github.com/SimoneRecchia/VibeGlobe/blob/main/COMMERCIAL.md
/**
 * @packageDocumentation
 * Vue 3 adapter: the {@link VibeGlobe} component and composables around the engine. Server-side rendering safe:
 * importing the package and rendering the component on the server never touch the browser or the GPU; the engine
 * starts on the client after mount.
 * @module @vibeglobe/vue
 */
export { VibeGlobe } from './vibe-globe.js';
export { useCamera, useControls, useGlobe, useLoading, useTiltAvailable, useViewMode } from './composables.js';
export type { ViewMode } from './composables.js';
export type { GlobeExtraOptions } from './globe-config.js';
export type { GlobeClickEvent } from '@vibeglobe/controls';
export { VibeControl, VibeDataLayer, VibeImageryLayer, VibeMarker } from './children.js';
export type { DataLayerKind } from './children.js';
export type { LayerLook, NetworkMode, NetworkModeTarget, ToggleMode } from './vibe-globe.js';
export type { QualityPresetChoice } from './quality.js';
export type { GlobeExtras } from './context.js';
