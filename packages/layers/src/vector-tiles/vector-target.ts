// SPDX-License-Identifier: PolyForm-Noncommercial-1.0.0. Copyright Simone Recchia. Free for noncommercial use;
// commercial use needs a license from the owner: https://github.com/SimoneRecchia/VibeGlobe/blob/main/COMMERCIAL.md
/**
 * What vector tiles draw through (ADR 0131): a renderer-neutral target, as `LayerRenderTarget` is for data layers
 * (ADR 0029, three.js never appears in this package). `@vibeglobe/renderer/vector-tiles` implements it for three.js
 * (`createVectorTileTarget`); tests record what is drawn. Attribute arrays are per vertex, with the sizes given.
 */
export type {
  AtlasRect,
  LabelQuads,
  RasterImage,
  RasterizedGlyph,
  VectorAtlas,
  VectorDraw,
  VectorLayerDraws,
  VectorMesh,
  VectorMeshData,
  VectorMeshKind,
  VectorMeshUpdate,
  VectorTileTarget,
} from '@vibeglobe/core';
