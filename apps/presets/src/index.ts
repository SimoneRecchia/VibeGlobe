// SPDX-License-Identifier: PolyForm-Noncommercial-1.0.0. Copyright Simone Recchia. Free for noncommercial use;
// commercial use needs a license from the owner: https://github.com/SimoneRecchia/VibeGlobe/blob/main/COMMERCIAL.md
/**
 * `@vibeglobe/presets`: ready map types built only from free sources whose terms allow commercial use and
 * redistribution, with each source's coverage, levels, licence and exact attribution (ADR 0182).
 *
 * @packageDocumentation
 */
export { europeOpen } from './europe.js';
export type {
  AddedSource,
  BaseMap,
  EuropeOpenOptions,
  EuropePreset,
  OfflineWrapper,
  Overlay,
  PresetMode,
} from './europe.js';
export { EUROPE_BOUNDS, EUROPE_LAND } from './europe-land.js';
export { EUROPE_SOURCES, EXCLUDED_SOURCES, TERMS_READ_DATE } from './sources.js';
export type { ExcludedSource, PresetSourceRecord, SourceTiers } from './sources.js';
export { LANDSCAPE_COLORS } from './landscape-style.js';
export { composeStyle } from './styles.js';
export type { HillshadeSource, StyleJson, StyleLayerJson, StyleSelection } from './styles.js';
