// SPDX-License-Identifier: PolyForm-Noncommercial-1.0.0. Copyright Simone Recchia. Free for noncommercial use;
// commercial use needs a license from the owner: https://github.com/SimoneRecchia/VibeGlobe/blob/main/COMMERCIAL.md
/**
 * @packageDocumentation
 * Input handling, gestures and navigation logic.
 * @module @vibeglobe/controls
 */
export { createControls } from './create-controls.js';
export type { NavigationControls } from './create-controls.js';
export type { ConnectedGlobe } from './camera-port.js';
export { watchClicks } from './clicks.js';
export type { GlobeClickEvent } from './clicks.js';
export { DEFAULT_CONTROLS_OPTIONS, DEFAULT_TILT_POLICY, resolveControlsOptions } from './options.js';
export type {
  ControlsOptions,
  GestureSwitches,
  InertiaSettings,
  KeyboardSettings,
  ResolvedControlsOptions,
  TiltPolicy,
  TouchSettings,
  WheelSettings,
} from './options.js';
