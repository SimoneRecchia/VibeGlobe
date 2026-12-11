// SPDX-License-Identifier: PolyForm-Noncommercial-1.0.0. Copyright Simone Recchia. Free for noncommercial use;
// commercial use needs a license from the owner: https://github.com/SimoneRecchia/VibeGlobe/blob/main/COMMERCIAL.md
/** Error codes the engine reports. */
export type GlobeErrorCode =
  | 'invalid-option'
  | 'invalid-coordinate'
  | 'unsupported-device'
  | 'renderer-failed'
  | 'resource-failed'
  | 'destroyed'
  | 'display-only'
  | 'aborted';

/** The engine's typed error: every failure the engine reports carries a stable code. */
export class GlobeError extends Error {
  readonly code: GlobeErrorCode;

  constructor(code: GlobeErrorCode, message: string, options?: { cause?: unknown }) {
    super(message, options);
    this.name = 'GlobeError';
    this.code = code;
  }
}

/** The message of anything thrown: an error's own, or the value as a string. */
export function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
