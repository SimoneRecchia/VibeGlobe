// SPDX-License-Identifier: PolyForm-Noncommercial-1.0.0. Copyright Simone Recchia. Free for noncommercial use;
// commercial use needs a license from the owner: https://github.com/SimoneRecchia/VibeGlobe/blob/main/COMMERCIAL.md
import type { Camera } from '../camera/camera.js';
import { projectToScreen } from '../camera/projection.js';
import { groundZoomFromMercatorZoom, mercatorZoomFromGroundZoom } from '../camera/zoom.js';
import type { GeodeticRad } from '../geodesy/ecef.js';
import { wrapDegrees } from './camera-state.js';
import type { GeoPosition, GeoScreenPoint, ScreenPoint } from './types.js';
import type { ValidView } from './validation.js';
import { morphPointInto, type MorphFrame } from '../view/morph.js';
import { pickMorphedAt, pickTerrainAt } from '../view/pick.js';
import type { ViewState } from '../view/view-state.js';
import { DEG_TO_RAD as RAD, RAD_TO_DEG as DEG } from '../geodesy/geodesic-angles.js';

const ecefScratch = new Float64Array(3);
const screenScratch = new Float64Array(2);
const pick: GeodeticRad = { longitudeRad: 0, latitudeRad: 0, heightMeters: 0 };
const pixel = new Float64Array(2);
const geodetic = new Float64Array(3);
/**
 * The camera whose frame is being drawn: its matrices and the view state are the frame's, brought up to date before the
 * draw, so the queries layers make while drawing (labels projected glyph by glyph, tiles picked under a grid) skip
 * updating them again for every point (KB-210). Module state, so the frame loop's classes keep their shape.
 */
let drawing: Camera | undefined;

/** Draws a frame with `renderer`, the queries layers make meanwhile reusing `camera` as the frame has it. */
export function renderDrawing<V, D>(
  camera: Camera,
  renderer: { render(view: V, draws: D): boolean },
  view: V,
  draws: D,
): boolean {
  drawing = camera;
  try {
    return renderer.render(view, draws);
  } finally {
    drawing = undefined;
  }
}

/** Brings the camera and the view up to date, unless they are the frame being drawn's. */
function current(camera: Camera, view: ViewState): void {
  if (drawing === camera) return;
  camera.update();
  view.update(camera);
}

/**
 * The position under a screen point as the frame shows it (ADR 0008: on the morphed surface, measured on the
 * ellipsoid; on the terrain drawn, with its height, when `heightAt` gives heights, F383), after bringing the camera and
 * view state up to date, or undefined off the surface.
 */
export function positionAt(
  camera: Camera,
  view: ViewState,
  point: ScreenPoint,
  heightAt?: (longitudeRad: number, latitudeRad: number) => number,
): GeoPosition | undefined {
  current(camera, view);
  pixel[0] = point.xPx;
  pixel[1] = point.yPx;
  pick.heightMeters = 0;
  const hit = heightAt
    ? pickTerrainAt(camera, view.morph, pixel, heightAt, pick)
    : pickMorphedAt(camera, view.morph, pixel, pick);
  if (!hit) return undefined;
  return {
    longitudeDeg: wrapDegrees(pick.longitudeRad * DEG),
    latitudeDeg: pick.latitudeRad * DEG,
    heightMeters: pick.heightMeters,
  };
}

/**
 * The screen point showing a position as the frame draws it (camera and view brought up to date), or undefined behind
 * it; behind the globe (F653) when, before the flat map's half of the morph, the eye lies below its tangent plane.
 */
export function screenOf(camera: Camera, view: ViewState, position: GeoPosition): GeoScreenPoint | undefined {
  current(camera, view);
  geodetic[0] = position.longitudeDeg * RAD;
  geodetic[1] = position.latitudeDeg * RAD;
  geodetic[2] = position.heightMeters ?? 0;
  morphPointInto(view.morph, geodetic, ecefScratch);
  if (!projectToScreen(camera, ecefScratch, screenScratch)) return undefined;
  let facing = 0;
  for (let i = 0; i < 3; i++) facing += (ecefScratch[i] ?? 0) * ((camera.eyeEcef[i] ?? 0) - (ecefScratch[i] ?? 0));
  return { xPx: screenScratch[0] ?? 0, yPx: screenScratch[1] ?? 0, behindGlobe: facing < 0 && view.morph.morph < 0.5 };
}

/** Gives a position-only jump requested before start the ground scale of the view it replaces. */
export function keepGroundScale(from: ValidView, view: ValidView): void {
  const groundZoom = groundZoomFromMercatorZoom(from.zoom, from.latitudeDeg * RAD);
  view.zoom = mercatorZoomFromGroundZoom(groundZoom, view.latitudeDeg * RAD);
}

/** The frame view the engine hands the renderer, updated in place each frame. */
export interface MutableFrameView {
  readonly morph: MorphFrame;
  readonly view: Float64Array;
  readonly projection: Float64Array;
  readonly eyeEcef: Float64Array;
  widthPx: number;
  heightPx: number;
  pixelRatio: number;
}

/** A frame view sharing the camera's matrices and the frame's morph, so updating those updates it. */
export function createFrameView(camera: Camera, morph: MorphFrame): MutableFrameView {
  return {
    morph,
    view: camera.view,
    projection: camera.projection,
    eyeEcef: camera.eyeEcef,
    widthPx: 1,
    heightPx: 1,
    pixelRatio: 1,
  };
}
