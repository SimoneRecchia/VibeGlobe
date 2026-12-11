// SPDX-License-Identifier: PolyForm-Noncommercial-1.0.0. Copyright Simone Recchia. Free for noncommercial use;
// commercial use needs a license from the owner: https://github.com/SimoneRecchia/VibeGlobe/blob/main/COMMERCIAL.md
import { FrameTimeGovernor, GOVERNOR_DEFAULTS, type GovernorOptions } from './governor.js';
import {
  adaptiveLadder,
  isPresetName,
  QUALITY_PRESETS,
  type QualityPresetName,
  type QualitySettings,
} from './presets.js';
import { browserHints, choosePreset, type CapabilityProfile, type DeviceHints, type PresetChoice } from './startup.js';

/** Settings as applied: the anisotropy resolved to a number of the device's range. */
export interface AppliedQualitySettings extends QualitySettings {
  readonly anisotropy: number;
}

/**
 * The part of a `Globe` adaptive quality drives (its public API). `setQualitySettings` is the engine hook that
 * applies level of detail and effects (docs/internal/parallel-tracks.md, "Hook requests"); until a globe has it, only the
 * resolution scale changes, through `setResolutionScale`.
 */
export interface QualityTarget {
  readonly capabilities: CapabilityProfile | undefined;
  on(event: 'frame' | 'idle' | 'movestart' | 'move' | 'moveend', handler: (payload: unknown) => void): () => void;
  setResolutionScale(scale: number): void;
  requestRender(): void;
  setQualitySettings?(settings: AppliedQualitySettings): void;
}

/** Options of {@link createQuality}. */
export interface QualityOptions {
  /** The preset, or 'auto' (default) to choose it from capability detection (F400). */
  readonly preset?: QualityPresetName | 'auto';
  /** Adaptive quality (F401, F402): on by default; `false` keeps the preset fixed; an object tunes the governor. */
  readonly adaptive?: boolean | GovernorOptions;
  /** Device hints for the 'auto' choice (default: read from the browser). */
  readonly hints?: DeviceHints;
  /** Clock in milliseconds that frame times are measured on (default `performance.now`). */
  readonly now?: () => number;
}

/** Why the quality changed. */
export type QualityChangeReason = 'start' | 'preset' | 'lower' | 'raise' | 'rest' | 'motion';

/** A change of the applied quality. */
export interface QualityChange {
  readonly reason: QualityChangeReason;
  readonly preset: QualityPresetName;
  /** The adaptive level: 0 is the preset, higher is cheaper. */
  readonly level: number;
  readonly settings: AppliedQualitySettings;
}

/** Quality presets and adaptive quality on one globe. */
export interface QualityController {
  readonly preset: QualityPresetName;
  /** Why 'auto' chose the preset; undefined for an explicit preset. */
  readonly choice: PresetChoice | undefined;
  readonly level: number;
  readonly settings: AppliedQualitySettings;
  readonly adaptive: boolean;
  /** Switches the preset at runtime (F399); the adaptive level restarts at the preset. */
  setPreset(preset: QualityPresetName): void;
  setAdaptive(enabled: boolean): void;
  /** Subscribes to quality changes; returns an unsubscribe function. */
  onChange(handler: (change: QualityChange) => void): () => void;
  /** Stops watching frames. The applied settings stay. */
  destroy(): void;
}

function resolve(
  settings: QualitySettings,
  capabilities: CapabilityProfile | undefined,
  pixelRatio: number | undefined,
): AppliedQualitySettings {
  const { maxPixelRatio, ...engine } = settings;
  const maxAnisotropy = Math.max(capabilities?.maxAnisotropy ?? 1, 1);
  const anisotropy = engine.anisotropy === 'max' ? maxAnisotropy : Math.min(engine.anisotropy, maxAnisotropy);
  // A dense screen draws no more pixels per CSS pixel than the level allows; the engine gets only its own settings.
  const densest = (maxPixelRatio ?? Infinity) / (pixelRatio ?? 1);
  const resolutionScale = Math.round(Math.min(engine.resolutionScale, densest) * 1000) / 1000;
  return { ...engine, anisotropy, resolutionScale };
}

function startPreset(
  target: QualityTarget,
  options: QualityOptions,
): { preset: QualityPresetName; choice: PresetChoice | undefined } {
  const requested = options.preset ?? 'auto';
  if (requested !== 'auto') {
    if (!isPresetName(requested)) throw new TypeError(`unknown quality preset ${String(requested)}`);
    return { preset: requested, choice: undefined };
  }
  const choice = target.capabilities
    ? choosePreset(target.capabilities, options.hints ?? browserHints())
    : { preset: 'medium' as const, reason: 'capabilities not known yet (create after globe.ready)' };
  return { preset: choice.preset, choice };
}

/**
 * A camera with no movement for this long and this many frames rests, though frames go on (an animation): the preset
 * shows in full. The frames keep a slow device's drag, whose frames can come without the input's next move, moving.
 */
const REST = { ms: 150, frames: 3 };
/**
 * Frames a movement from rest draws back to back at the preset before a lowered level returns: the level comes back
 * only when they are slow, and is forgotten when they are fast (F714).
 */
const TRIAL_FRAMES = 6;

class Quality implements QualityController {
  preset: QualityPresetName;
  choice: PresetChoice | undefined;
  adaptive: boolean;
  settings: AppliedQualitySettings;
  private ladder: QualitySettings[];
  private governor: FrameTimeGovernor;
  private readonly handlers = new Set<(change: QualityChange) => void>();
  private readonly unsubscribe: (() => void)[];
  private readonly now: () => number;
  private readonly governorOptions: GovernorOptions;
  /** The device pixel ratio at the start, which the levels' `maxPixelRatio` is measured against. */
  private readonly pixelRatio: number | undefined;
  /** When a movement event last came, and the frames since; before the first, every frame is judged. */
  private movedAtMs = Number.NEGATIVE_INFINITY;
  private stillFrames = 0;
  /** The rest of a camera that stopped just before the engine idled, due when no movement came for `REST.ms`. */
  private restTimer: ReturnType<typeof setTimeout> | undefined;
  /** The camera rests: the preset shows in full and frames are not judged. */
  private resting = false;
  /** Frames of a movement's trial drawn so far (-1: none under way), and the time of its first. */
  private trialFrames = -1;
  private trialStartMs = 0;

  constructor(
    private readonly target: QualityTarget,
    options: QualityOptions,
  ) {
    this.now = options.now ?? (() => globalThis.performance.now());
    this.governorOptions = typeof options.adaptive === 'object' ? options.adaptive : {};
    this.adaptive = options.adaptive !== false;
    this.pixelRatio = (options.hints ?? browserHints()).pixelRatio;
    ({ preset: this.preset, choice: this.choice } = startPreset(target, options));
    this.ladder = adaptiveLadder(QUALITY_PRESETS[this.preset]);
    this.governor = new FrameTimeGovernor(this.ladder.length, this.governorOptions);
    this.settings = resolve(QUALITY_PRESETS[this.preset], target.capabilities, this.pixelRatio);
    this.unsubscribe = [
      target.on('frame', () => this.frame()),
      target.on('idle', () => {
        this.governor.idle();
        this.restAfterIdle();
      }),
      target.on('movestart', () => this.move()),
      target.on('move', () => this.move()),
      target.on('moveend', () => this.move()),
    ];
    this.apply(0, 'start');
  }

  get level(): number {
    return this.governor.level;
  }

  private frame(): void {
    if (!this.adaptive || this.resting) return;
    const still = ++this.stillFrames >= REST.frames && this.now() - this.movedAtMs >= REST.ms;
    if (still && this.movedAtMs > Number.NEGATIVE_INFINITY) return this.rest();
    if (this.trialFrames >= 0) return this.trial();
    const decision = this.governor.frame(this.now());
    if (decision) this.apply(decision.level, decision.direction);
  }

  // A level lowered once came back with every movement, though frames were fast again (KB-345): it returns only when
  // the movement's first frames, drawn back to back so they measure the drawing and not the input, are slow.
  private trial(): void {
    const nowMs = this.now();
    if (this.trialFrames++ === 0) this.trialStartMs = nowMs;
    if (this.trialFrames <= TRIAL_FRAMES) return this.target.requestRender();
    this.trialFrames = -1;
    const { targetFrameMs, lowerAbove } = { ...GOVERNOR_DEFAULTS, ...this.governorOptions };
    const slow = (nowMs - this.trialStartMs) / TRIAL_FRAMES > targetFrameMs * lowerAbove;
    const level = slow ? this.governor.level : 0;
    this.governor.reset(level, nowMs);
    this.apply(level, slow ? 'motion' : 'raise');
  }

  // A still view is drawn once, so its cost does not matter: it turns sharp the moment the camera stops.
  private rest(): void {
    if (this.resting || !this.adaptive) return;
    this.resting = true;
    this.trialFrames = -1;
    if (this.governor.level > 0) this.apply(0, 'rest');
  }

  private restAfterIdle(): void {
    if (this.movedAtMs === Number.NEGATIVE_INFINITY || this.resting) return;
    const waitMs = REST.ms - (this.now() - this.movedAtMs);
    if (waitMs <= 0) return this.rest();
    clearTimeout(this.restTimer);
    this.restTimer = setTimeout(() => this.restAfterIdle(), waitMs);
  }

  private move(): void {
    this.movedAtMs = this.now();
    this.stillFrames = 0;
    clearTimeout(this.restTimer);
    if (!this.resting) return;
    this.resting = false;
    if (this.adaptive && this.governor.level > 0) this.trialFrames = 0;
  }

  private apply(level: number, reason: QualityChangeReason): void {
    this.settings = resolve(
      this.ladder[level] ?? QUALITY_PRESETS[this.preset],
      this.target.capabilities,
      this.pixelRatio,
    );
    this.target.setResolutionScale(this.settings.resolutionScale);
    this.target.setQualitySettings?.(this.settings);
    this.target.requestRender();
    const change: QualityChange = { reason, preset: this.preset, level, settings: this.settings };
    for (const handler of this.handlers) handler(change);
  }

  setPreset(preset: QualityPresetName): void {
    if (!isPresetName(preset)) throw new TypeError(`unknown quality preset ${String(preset)}`);
    this.preset = preset;
    this.choice = undefined;
    this.ladder = adaptiveLadder(QUALITY_PRESETS[preset]);
    this.governor = new FrameTimeGovernor(this.ladder.length, this.governorOptions);
    this.governor.reset(0, this.now());
    this.apply(0, 'preset');
  }

  setAdaptive(enabled: boolean): void {
    this.adaptive = enabled;
    if (!enabled && this.governor.level !== 0) {
      this.governor.reset(0, this.now());
      this.apply(0, 'preset');
    } else this.governor.reset(this.governor.level, this.now());
  }

  onChange(handler: (change: QualityChange) => void): () => void {
    this.handlers.add(handler);
    return () => this.handlers.delete(handler);
  }

  destroy(): void {
    clearTimeout(this.restTimer);
    for (const stop of this.unsubscribe) stop();
    this.handlers.clear();
  }
}

/**
 * Applies a quality preset to a globe and, unless `adaptive` is false, adapts it to the frame time (F399–F402): it
 * measures the interval between drawn frames, lowers one ladder step ({@link adaptiveLadder}) when frames stay slow
 * and raises one step back once they are fast for the governor's stable interval. The lowered level applies while the
 * camera moves: once it rests (the engine idles, or no movement event came for 150 ms while frames go on, as an
 * animation draws them, three frames at least) the preset shows in full (F688); the next movement draws its first
 * frames back to back at the preset, and brings the level back only if they are slow, else forgets it (F714). Create
 * it after `globe.ready`, so the 'auto' preset reads the device's capabilities; an explicit preset overrides detection.
 */
export function createQuality(target: QualityTarget, options: QualityOptions = {}): QualityController {
  return new Quality(target, options);
}
