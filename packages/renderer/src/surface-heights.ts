// SPDX-License-Identifier: PolyForm-Noncommercial-1.0.0. Copyright Simone Recchia. Free for noncommercial use;
// commercial use needs a license from the owner: https://github.com/SimoneRecchia/VibeGlobe/blob/main/COMMERCIAL.md
/**
 * The surface material's terrain heights in TSL (ADR 0006 §4, §5): per-draw flags and transforms, the height grids'
 * sampling, and the stitched edges and polar cap fade (KB-178, KB-180).
 */
import {
  clamp,
  exp2,
  float,
  floor,
  Fn,
  If,
  int,
  ivec2,
  min,
  mix,
  select,
  textureLoad,
  textureSize,
  vec2,
  vec3,
  vec4,
} from 'three/tsl';
import { DataTexture, FloatType, NearestFilter, RedFormat, type Node, type TextureNode } from 'three/webgpu';

/**
 * The height grid of a surface without terrain: 2 × 2 vertices at height 0 (one cell, so the sampling below needs no
 * special case). Float32 with nearest filtering, like every height texture (`tile-textures.ts`).
 */
export function createFlatHeights(): DataTexture {
  const texture = new DataTexture(new Float32Array(4), 2, 2, RedFormat, FloatType);
  texture.minFilter = NearestFilter;
  texture.magFilter = NearestFilter;
  texture.generateMipmaps = false;
  texture.needsUpdate = true;
  return texture;
}

/** Bit `bit` (a power of two) of a float holding small integer flags, as 0 or 1. */
export function flag(flags: Node<'float'>, bit: number): Node<'float'> {
  return floor(flags.div(bit)).mod(2);
}

/**
 * The height at `uv` of a grid texture of (cells + 1)² vertices (`terrain/sample-height.ts`, ADR 0006 §5): piecewise
 * linear over cells split along the north-west to south-east diagonal, read with `textureLoad` (no filtering of
 * float textures needed), positions clamped to the tile.
 */
function sampleHeight(heights: TextureNode, uv: Node<'vec2'>): Node<'float'> {
  // textureSize is typed without its components.
  const size = textureSize(heights, int(0)) as unknown as Node<'ivec2'>;
  const cells = float(size.x).sub(1);
  const x = clamp(uv.x, 0, 1).mul(cells);
  const y = clamp(uv.y, 0, 1).mul(cells);
  const col = min(floor(x), cells.sub(1));
  const row = min(floor(y), cells.sub(1));
  const fx = x.sub(col);
  const fy = y.sub(row);
  const at = (dx: number, dy: number): Node<'float'> =>
    textureLoad(heights, ivec2(int(col.add(dx)), int(row.add(dy)))).x;
  const nw = at(0, 0);
  const ne = at(1, 0);
  const sw = at(0, 1);
  const se = at(1, 1);
  const upper = nw.add(ne.sub(nw).mul(fx)).add(se.sub(ne).mul(fy));
  const lower = nw.add(se.sub(sw).mul(fx)).add(sw.sub(nw).mul(fy));
  return select(fx.greaterThanEqual(fy), upper, lower);
}

/** Column `index` of a matrix uniform (the matrix times a unit vector). */
export function column(matrix: Node<'mat4'>, index: number): Node<'vec4'> {
  return matrix.mul(vec4(index === 0 ? 1 : 0, index === 1 ? 1 : 0, index === 2 ? 1 : 0, index === 3 ? 1 : 0));
}

/** Tile coordinates through one transform column, with v linear in latitude when `geographic` is 1. */
export function mapUv(tileUv: Node<'vec3'>, transform: Node<'vec4'>, geographic: Node<'float'>): Node<'vec2'> {
  const v = mix(tileUv.y, tileUv.z, geographic);
  return vec2(tileUv.x.mul(transform.x).add(transform.z), v.mul(transform.y).add(transform.w));
}

/** Within this of 0 or 1, a tile coordinate lies on the tile's edge (mesh rows and columns are k / 16). */
const ON_EDGE = 1e-4;

/** True for a vertex on an edge whose bit is set in `edges` (north 1, east 2, south 4, west 8). */
function onMarkedEdge(tileUv: Node<'vec3'>, edges: Node<'float'>): Node<'bool'> {
  const north = tileUv.y.lessThan(ON_EDGE).and(flag(edges, 1).greaterThan(0.5));
  const east = tileUv.x.greaterThan(1 - ON_EDGE).and(flag(edges, 2).greaterThan(0.5));
  const south = tileUv.y.greaterThan(1 - ON_EDGE).and(flag(edges, 4).greaterThan(0.5));
  const west = tileUv.x.lessThan(ON_EDGE).and(flag(edges, 8).greaterThan(0.5));
  return north.or(east).or(south).or(west);
}

/**
 * The terrain height of a vertex: displaced along the ellipsoid normal by mix(H_from, H_to, morph) (ADR 0006 §4, §5),
 * the morph sampling the second grid only while it runs; edges next to coarser terrain take its heights instead
 * (KB-178), and polar caps fade them to the ellipsoid (KB-180), both from the draw's `tones` columns 2 and 3.
 */
export function terrainHeight(
  tileUv: Node<'vec3'>,
  grids: { heights: TextureNode; fromHeights: TextureNode; stitchHeights: TextureNode },
  transforms: Node<'mat4'>,
  params: Node<'vec4'>,
  tones: Node<'mat4'>,
): Node<'float'> {
  const stitch = column(tones, 2);
  const at = (uv: Node<'vec3'>): Node<'float'> => {
    const h = sampleHeight(grids.heights, mapUv(uv, column(transforms, 2), flag(params.x, 4))).toVar();
    If(params.z.lessThan(1), () => {
      const from = sampleHeight(grids.fromHeights, mapUv(uv, column(transforms, 3), flag(params.x, 8)));
      h.assign(mix(from, h, params.z));
    });
    If(onMarkedEdge(uv, stitch.x), () => {
      h.assign(sampleHeight(grids.stitchHeights, mapUv(uv, column(tones, 3), flag(params.x, 4))));
    });
    return h;
  };
  return Fn(() => {
    const h = at(tileUv).toVar();
    // An edge next to a coarser mesh follows its segments, a vertex every 2^levels of ours (KB-302), the levels three
    // bits per edge: north and south edges along u, east and west ones along v (the geographic v moved alike).
    const { x, y } = tileUv;
    const bit = select(
      y.lessThan(ON_EDGE),
      1,
      select(
        x.greaterThan(1 - ON_EDGE),
        8,
        select(y.greaterThan(1 - ON_EDGE), 64, select(x.lessThan(ON_EDGE), 512, 4096)),
      ),
    );
    const step = exp2(floor(stitch.y.div(bit)).mod(8))
      .div(16)
      .toVar();
    If(step.greaterThan(0.1), () => {
      const ns = bit.equal(1).or(bit.equal(64));
      const along = select(ns, x, y);
      const start = floor(along.div(step)).mul(step);
      const axis = select(ns, vec3(1, 0, 0), vec3(0, 1, 1));
      const moved = (by: Node<'float'>): Node<'float'> => at(tileUv.add(axis.mul(start.add(by).sub(along))));
      h.assign(mix(moved(float(0)), moved(step), along.sub(start).div(step)));
    });
    return h.mul(mix(stitch.z, stitch.w, tileUv.z));
  })();
}
