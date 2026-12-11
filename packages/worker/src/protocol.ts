// SPDX-License-Identifier: PolyForm-Noncommercial-1.0.0. Copyright Simone Recchia. Free for noncommercial use;
// commercial use needs a license from the owner: https://github.com/SimoneRecchia/VibeGlobe/blob/main/COMMERCIAL.md
/**
 * The message protocol between the worker pool (`@vibeglobe/core`, `scheduler/worker-protocol.ts`) and this worker
 * program, and the task contract (ADR 0011 rules 3, 5 and 6). Core owns the shapes; an incompatible change bumps
 * `WORKER_PROTOCOL_VERSION` on both sides at once.
 */
import type { WorkerRequest } from '@vibeglobe/core';

export { serializeTaskError, WORKER_PROTOCOL_VERSION } from '@vibeglobe/core';
export type {
  SerializedTaskError,
  TaskContext,
  TaskFunction,
  TaskOutput,
  TaskTable,
  WorkerCancelMessage,
  WorkerEndpoint,
  WorkerEndpointFactory,
  WorkerMessage,
  WorkerReadyMessage,
  WorkerReply,
  WorkerRequest,
  WorkerRunMessage,
} from '@vibeglobe/core';

/**
 * Build id announced in the handshake and expected by the factory of `createWorkers()`, so a stale cached worker file
 * of another release is refused instead of answering in a different dialect.
 */
export const WORKER_BUILD_ID = '@vibeglobe/worker@0.0.0';

/** Stable codes of task failures raised by this package's tasks. */
export type TaskErrorCode =
  | 'invalid-input'
  | 'undecodable'
  | 'unsupported'
  | 'format-unsupported'
  | 'cancelled'
  | 'unknown-task'
  /** The input decodes, but holds no data (a tile of the source's blank color, F618). */
  | 'no-data'
  /**
   * The module of a lazily loaded task failed to load: the worker cannot load it again (browsers keep a failed
   * dynamic import), so it asks to be replaced (TG-04).
   */
  | 'module-unavailable';

/** A typed task failure; its `code` crosses the thread boundary and becomes the pool error's `taskCode`. */
export class TaskError extends Error {
  readonly code: TaskErrorCode;

  constructor(code: TaskErrorCode, message: string) {
    super(message);
    this.name = 'TaskError';
    this.code = code;
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

/** A task's input object with its `bytes` an `ArrayBuffer`; fails with `invalid-input` otherwise. */
export function inputWithBytes(
  task: string,
  input: unknown,
): Record<string, unknown> & { readonly bytes: ArrayBuffer } {
  if (!isRecord(input) || !(input['bytes'] instanceof ArrayBuffer))
    throw new TaskError('invalid-input', `${task} needs \`bytes\` (ArrayBuffer)`);
  return input as Record<string, unknown> & { readonly bytes: ArrayBuffer };
}

/** The error of a task cancelled while it ran. */
export const cancelled = (task: string): TaskError => new TaskError('cancelled', `${task} was cancelled`);

/** Validates a message received from the main thread; anything else gives `undefined` and is ignored. */
export function parseWorkerRequest(data: unknown): WorkerRequest | undefined {
  if (!isRecord(data) || typeof data['id'] !== 'number') return undefined;
  const id = data['id'];
  if (data['kind'] === 'cancel') return { kind: 'cancel', id };
  const task = data['task'];
  if (data['kind'] !== 'run' || typeof task !== 'string') return undefined;
  return { kind: 'run', id, task, input: data['input'] };
}
