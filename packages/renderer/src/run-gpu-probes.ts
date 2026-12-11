// SPDX-License-Identifier: PolyForm-Noncommercial-1.0.0. Copyright Simone Recchia. Free for noncommercial use;
// commercial use needs a license from the owner: https://github.com/SimoneRecchia/VibeGlobe/blob/main/COMMERCIAL.md
/**
 * `@vibeglobe/renderer/gpu-probes`: the GPU readback probes of ADR 0004 and 0005, an entry of their own so a globe's
 * bundle carries none of them.
 *
 * @packageDocumentation
 */
import type { GpuProbeOptions, GpuProbeResult } from './gpu-probes.js';

export type { GpuProbeOptions, GpuProbeResult } from './gpu-probes.js';

/**
 * Runs the GPU readback probes of ADR 0004 (eye-relative precision, reassociation canary) and ADR 0005 (depth
 * reconstruction) on a renderer set up like the engine's. A diagnostic for tests and the hardware matrix
 * (`docs/internal/hardware-testing.md`), not part of drawing a globe; three.js loads only when it is called.
 */
export async function runGpuProbes(options: GpuProbeOptions): Promise<GpuProbeResult> {
  const { runGpuProbesNow } = await import('./gpu-probes.js');
  return runGpuProbesNow(options);
}
