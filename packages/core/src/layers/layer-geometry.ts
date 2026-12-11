// SPDX-License-Identifier: PolyForm-Noncommercial-1.0.0. Copyright Simone Recchia. Free for noncommercial use;
// commercial use needs a license from the owner: https://github.com/SimoneRecchia/VibeGlobe/blob/main/COMMERCIAL.md
import { geodeticToEcef } from '../geodesy/ecef.js';
import { meshOrigin, writeMeshVertex } from '../surface/surface-mesh.js';
import type { LayerRenderTarget } from './layer-target.js';
import type { FrameView } from '../globe/types.js';
import { morphPointInto } from '../view/morph.js';
import { DEG_TO_RAD as RAD } from '../geodesy/geodesic-angles.js';

const at = new Float64Array(2);
const vertexGeodetic = new Float64Array(3);

/** Where a layer batch's vertices are measured from (ADR 0037): an ECEF origin and a plane center, both float64. */
export interface LayerOrigin {
  readonly originEcef: Float64Array;
  readonly planeCenter: Float64Array;
}

/** The origin of a batch whose features lie around a position (degrees): the surface's precision path (ADR 0004). */
export function layerOrigin(longitudeDeg: number, latitudeDeg: number): LayerOrigin {
  return meshOrigin(longitudeDeg * RAD, latitudeDeg * RAD);
}

/** Vertex attributes of layer geometry, the surface tile's layout (`TileMeshData`): offsets, normals and planes. */
export interface LayerVertices {
  /** Offsets of the ground point (height 0) from the origin, xyz, meters. */
  readonly positions: Float32Array;
  /** Unit ellipsoid normals, xyz, along which heights raise the vertex. */
  readonly normals: Float32Array;
  /** Mercator offsets from the plane center, a 0 drop and the Mercator scale k(φ), four per vertex (ADR 0008). */
  readonly planes: Float32Array;
}

/**
 * Writes vertex `index` of a layer mesh at a position in degrees: the same attributes a surface tile vertex carries, so
 * the renderer places it between the globe and the flat map with the surface's precision (ADR 0037).
 */
export function writeLayerVertex(
  out: LayerVertices,
  index: number,
  longitudeDeg: number,
  latitudeDeg: number,
  origin: LayerOrigin,
): void {
  at[0] = longitudeDeg;
  at[1] = latitudeDeg;
  writeLayerVertexAt(out, index, at, origin);
}

/**
 * {@link writeLayerVertex} with the position (longitude and latitude in degrees) read from `position[0..1]`: per-frame
 * callers (a live feed's rewritten points, F378) pass doubles in arrays, never as call arguments, which V8 boxes where it
 * does not inline the call (ADR 0018). Allocates nothing.
 */
export function writeLayerVertexAt(
  out: LayerVertices,
  index: number,
  position: Float64Array,
  origin: LayerOrigin,
): void {
  vertexGeodetic[0] = (position[0] ?? 0) * RAD;
  vertexGeodetic[1] = (position[1] ?? 0) * RAD;
  vertexGeodetic[2] = 0;
  writeMeshVertex(out, index, vertexGeodetic, origin);
}

/** What a layer target or a model renderer does that changes the frame, then what it only answers or records. */
const CHANGES = [
  'createBatch',
  'growBatch',
  'writeRange',
  'writeStrings',
  'writeGeometry',
  'setUniform',
  'setCount',
  'setOrder',
  'setVisible',
  'release',
  'addImage',
  'load',
  'setPose',
  'remove',
  'setHighlight',
  'loadSet',
  'setInstances',
  'setInstanceHighlight',
  'setInstanceAngles',
];
const QUERIES = ['pick', 'stats', 'measureText', 'setPickId', 'drawnInstances', 'setBounds'];

/** A layer target whose every change also asks for a frame, so it shows on the next frame (ADR 0037); its models too. */
export function requestingTarget(
  target: LayerRenderTarget | undefined,
  requestRender: () => void,
): LayerRenderTarget | undefined {
  if (!target) return undefined;
  const requesting = <T extends object>(object: T): T => {
    const wrapped: Record<string, unknown> = {};
    for (const name of [...CHANGES, ...QUERIES]) {
      const call: unknown = (object as Record<string, unknown>)[name];
      if (typeof call !== 'function') continue;
      const bound = (call as (...args: unknown[]) => unknown).bind(object);
      wrapped[name] = QUERIES.includes(name)
        ? bound
        : (...args: unknown[]): unknown => {
            const result = bound(...args);
            requestRender();
            return result;
          };
    }
    return wrapped as T;
  };
  const wrapped = requesting(target);
  return target.models ? { ...wrapped, models: requesting(target.models) } : wrapped;
}

const geodetic = new Float64Array(3);
const morphed = new Float64Array(3);
const ground = new Float64Array(3);

/**
 * The screen position (CSS pixels, into `out[0..1]`) where a frame draws a layer position (degrees, meters), on the
 * morphed surface (ADR 0008); false behind the eye or, on the globe (m < ½), behind its horizon. For picking and tests
 * of layer drawing (ADR 0037). Allocates nothing.
 */
export function projectLayerPoint(
  view: FrameView,
  longitudeDeg: number,
  latitudeDeg: number,
  heightMeters: number,
  out: Float64Array,
): boolean {
  geodetic[0] = longitudeDeg * RAD;
  geodetic[1] = latitudeDeg * RAD;
  geodetic[2] = heightMeters;
  morphPointInto(view.morph, geodetic, morphed);
  const eye = view.eyeEcef;
  const x = (morphed[0] ?? 0) - (eye[0] ?? 0);
  const y = (morphed[1] ?? 0) - (eye[1] ?? 0);
  const z = (morphed[2] ?? 0) - (eye[2] ?? 0);
  if ((view.morph.factors[0] ?? 0) < 0.5) {
    geodeticToEcef(geodetic[0] ?? 0, geodetic[1] ?? 0, 0, ground);
    // The ellipsoid normal is close enough to the geocentric direction for this horizon test.
    const facing = (ground[0] ?? 0) * x + (ground[1] ?? 0) * y + (ground[2] ?? 0) * z;
    if (facing > 0) return false;
  }
  const v = view.view;
  const p = view.projection;
  const vx = (v[0] ?? 0) * x + (v[4] ?? 0) * y + (v[8] ?? 0) * z + (v[12] ?? 0);
  const vy = (v[1] ?? 0) * x + (v[5] ?? 0) * y + (v[9] ?? 0) * z + (v[13] ?? 0);
  const vz = (v[2] ?? 0) * x + (v[6] ?? 0) * y + (v[10] ?? 0) * z + (v[14] ?? 0);
  const vw = (v[3] ?? 0) * x + (v[7] ?? 0) * y + (v[11] ?? 0) * z + (v[15] ?? 1);
  const cx = (p[0] ?? 0) * vx + (p[4] ?? 0) * vy + (p[8] ?? 0) * vz + (p[12] ?? 0) * vw;
  const cy = (p[1] ?? 0) * vx + (p[5] ?? 0) * vy + (p[9] ?? 0) * vz + (p[13] ?? 0) * vw;
  const cw = (p[3] ?? 0) * vx + (p[7] ?? 0) * vy + (p[11] ?? 0) * vz + (p[15] ?? 0) * vw;
  if (!(cw > 0)) return false;
  out[0] = ((cx / cw + 1) / 2) * view.widthPx;
  out[1] = ((1 - cy / cw) / 2) * view.heightPx;
  return true;
}
