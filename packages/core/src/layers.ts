// SPDX-License-Identifier: PolyForm-Noncommercial-1.0.0. Copyright Simone Recchia. Free for noncommercial use;
// commercial use needs a license from the owner: https://github.com/SimoneRecchia/VibeGlobe/blob/main/COMMERCIAL.md
/**
 * Layer point projection for renderers (`@vibeglobe/core/layers`): a layer point's place on the globe, the flat map
 * and their morph, for picking and placing models. The engine's own frame needs none of it, so it stays out of the
 * main entry; the vertex writers the layer packages share stay there. The failure classes of ADR 0007 too, so the
 * vector tiles retry what the imagery and terrain retry.
 * @packageDocumentation
 * @module @vibeglobe/core/layers
 */
export { projectLayerPoint } from './layers/layer-geometry.js';
export { FAILURE_TRANSIENT, classifyTransportResult } from './scheduler/failure-policy.js';
