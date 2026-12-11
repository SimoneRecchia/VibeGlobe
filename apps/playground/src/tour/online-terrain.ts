// SPDX-License-Identifier: PolyForm-Noncommercial-1.0.0. Copyright Simone Recchia. Free for noncommercial use;
// commercial use needs a license from the owner: https://github.com/SimoneRecchia/VibeGlobe/blob/main/COMMERCIAL.md
/**
 * `?showcase=1&terrain=mapterhorn`: the Europe preset's online terrain (Mapterhorn's Terrarium tiles), which the tour's
 * Real terrain scene reloads the page with once the visitor agrees to go online. Loaded only then.
 */
import type { GlobeOptions } from '@vibeglobe/core';
import { europeOpen } from '@vibeglobe/presets';
import { createWorkers } from '@vibeglobe/worker';

const terrain = europeOpen().terrain;

/** The globe's terrain and the workers that decode it. */
export const onlineTerrain: Pick<GlobeOptions, 'terrain' | 'workers'> = terrain
  ? { terrain, workers: createWorkers() }
  : {};
