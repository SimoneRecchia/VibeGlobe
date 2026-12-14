// SPDX-License-Identifier: PolyForm-Noncommercial-1.0.0. Copyright Simone Recchia. Free for noncommercial use;
// commercial use needs a license from the owner: https://github.com/SimoneRecchia/VibeGlobe/blob/main/COMMERCIAL.md
import type { ControlsOptions, NavigationControls } from '@vibeglobe/controls';
import type { Globe, GlobeOptions, ImagerySource, ViewInit } from '@vibeglobe/core';
import { createRenderer, type BackendChoice, type RendererOptions } from '@vibeglobe/renderer';
import { earthBase } from '@vibeglobe/sources';
import { createWorkers } from '@vibeglobe/worker';

/** Engine options the component passes through unchanged (everything it does not build itself). */
export type GlobeExtraOptions = Omit<
  GlobeOptions,
  'container' | 'renderer' | 'controls' | 'baseImageryUrl' | 'view' | 'imagery' | 'workers'
>;

/** What the component needs to start an engine: its props, resolved. */
export interface GlobeConfig {
  /** The base image; without one, the day image of `earthImages` and its polar caps. */
  readonly baseImageryUrl?: string | undefined;
  /** The folder of the images of the whole Earth, or false for none (ADR 0198); read only without a base image. */
  readonly earthImages?: string | false | undefined;
  readonly backend: BackendChoice;
  /** Navigation: off (false), the defaults (true) or these options (F625's tilt policy, the navigation mode…). */
  readonly controls: boolean | ControlsOptions;
  /** The glTF loader for models and model sets (F627), passed to the renderer. */
  readonly gltf?: RendererOptions['gltf'] | undefined;
  readonly view: ViewInit;
  readonly imagery?: readonly ImagerySource[] | undefined;
  readonly workers?: GlobeOptions['workers'];
  readonly options?: GlobeExtraOptions | undefined;
}

/**
 * The engine options for a configuration: a renderer in the container, the default navigation controls, and the
 * engine's bundled workers when imagery sources need decoding and the host passes none.
 */
export function globeOptions(
  container: HTMLElement,
  config: GlobeConfig,
  controls: NavigationControls | undefined,
): GlobeOptions {
  const imagery = config.imagery ?? [];
  const workers = config.workers ?? (imagery.length > 0 ? createWorkers() : undefined);
  const base = config.baseImageryUrl ? { baseImageryUrl: config.baseImageryUrl } : earthBase(config.earthImages);
  return {
    ...base,
    ...config.options,
    container,
    renderer: createRenderer({ backend: config.backend, ...(config.gltf ? { gltf: config.gltf } : {}) }),
    ...(controls ? { controls } : {}),
    view: config.view,
    ...(imagery.length > 0 ? { imagery } : {}),
    ...(workers ? { workers } : {}),
  };
}

/**
 * The view fields that differ from the camera by more than rounding, or undefined when none do. With the `previous`
 * props, only fields whose prop changed count: the others stay where the user navigated (KB-146).
 */
export function changedView(camera: Globe['camera'], view: ViewInit, previous?: ViewInit): ViewInit | undefined {
  const changed: Record<string, number> = {};
  const fields = [
    ['longitudeDeg', camera.longitudeDeg],
    ['latitudeDeg', camera.latitudeDeg],
    ['zoom', camera.zoom],
    ['headingDeg', camera.headingDeg],
    ['tiltDeg', camera.tiltDeg],
  ] as const;
  for (const [field, current] of fields) {
    const wanted = view[field];
    if (previous !== undefined && previous[field] === wanted) continue;
    if (wanted !== undefined && Math.abs(wanted - current) > 1e-9) changed[field] = wanted;
  }
  return Object.keys(changed).length > 0 ? changed : undefined;
}

/** The controls a configuration asks for: none for false, the defaults for true, else these options. */
export function controlsOptions(controls: boolean | ControlsOptions): ControlsOptions | undefined | false {
  if (controls === false) return false;
  return controls === true ? undefined : controls;
}
