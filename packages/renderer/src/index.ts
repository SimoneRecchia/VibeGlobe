// SPDX-License-Identifier: PolyForm-Noncommercial-1.0.0. Copyright Simone Recchia. Free for noncommercial use;
// commercial use needs a license from the owner: https://github.com/SimoneRecchia/VibeGlobe/blob/main/COMMERCIAL.md
/**
 * @packageDocumentation
 * Renderer backend: WebGPU with automatic WebGL2 fallback, shaders, GPU resource management.
 * @module @vibeglobe/renderer
 */
export { createRenderer } from './create-renderer.js';
export type { RendererOptions } from './create-renderer.js';
export type { GltfLoader, GltfLoaderFactory } from './layer-models.js';
export type { BackendChoice, DepthChoice } from './three-backend.js';
export type { ThreeExtensionContext } from './extensions.js';
export { gpuLoad } from './gpu-load.js';
