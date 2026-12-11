// SPDX-License-Identifier: PolyForm-Noncommercial-1.0.0. Copyright Simone Recchia. Free for noncommercial use;
// commercial use needs a license from the owner: https://github.com/SimoneRecchia/VibeGlobe/blob/main/COMMERCIAL.md
import type { BackendChoice, DepthChoice } from './three-backend.js';

/** How a backend is set up: the `RendererOptions` it uses. */
export interface BackendSettings {
  readonly choice: BackendChoice;
  readonly depth: DepthChoice;
  /** Measures each frame's GPU time with timestamp queries where the device offers them (benchmarks only). */
  readonly gpuTiming: boolean;
  /** Multisampled anti-aliasing of the canvas (F397). */
  readonly antialias: boolean;
  /** The compressed families KTX2 imagery may use, among the device's; undefined for all of them. */
  readonly compressedTextures: readonly string[] | undefined;
}
