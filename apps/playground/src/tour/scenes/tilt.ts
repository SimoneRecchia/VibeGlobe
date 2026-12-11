// SPDX-License-Identifier: PolyForm-Noncommercial-1.0.0. Copyright Simone Recchia. Free for noncommercial use;
// commercial use needs a license from the owner: https://github.com/SimoneRecchia/VibeGlobe/blob/main/COMMERCIAL.md
/** The showcase's tilt policy (on unless `?tiltPolicy=0`), lifted by the scenes that tilt views of whole regions. */
import type { SceneContext } from '../types.js';

/** Whether the page started with the tilt policy. */
export const TILT_POLICY = new URLSearchParams(location.search).get('tiltPolicy') !== '0';

/** Lets the scene tilt at any distance, and restores the policy when it is left. */
export function freeTilt(context: SceneContext): void {
  context.navigation?.setTiltPolicy(false);
  context.defer(() => context.navigation?.setTiltPolicy(TILT_POLICY));
}
