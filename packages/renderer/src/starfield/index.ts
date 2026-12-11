// SPDX-License-Identifier: PolyForm-Noncommercial-1.0.0. Copyright Simone Recchia. Free for noncommercial use;
// commercial use needs a license from the owner: https://github.com/SimoneRecchia/VibeGlobe/blob/main/COMMERCIAL.md
// `@vibeglobe/renderer/starfield`: the optional space background, stars and the Milky Way (ADR 0181).
export { addSpaceBackground } from './space-background.js';
export type {
  SpaceBackground,
  SpaceBackgroundGlobe,
  SpaceBackgroundInit,
  SpaceBackgroundOptions,
} from './space-background.js';
export { celestialToEcef, greenwichSiderealTimeRad } from './sky-orientation.js';
