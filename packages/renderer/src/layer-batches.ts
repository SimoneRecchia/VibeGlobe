// SPDX-License-Identifier: PolyForm-Noncommercial-1.0.0. Copyright Simone Recchia. Free for noncommercial use;
// commercial use needs a license from the owner: https://github.com/SimoneRecchia/VibeGlobe/blob/main/COMMERCIAL.md
import { rebuildLater, sameValues, touchBatch } from './layer-pick-grid.js';
import {
  ATTRIBUTE_COMPONENTS,
  type BatchAttribute,
  type BatchDescriptor,
  type BatchHandle,
  type BatchStringChannel,
  type DepthPath,
  type FeatureGeometry,
  type FrameView,
  type LayerGround,
  type LayerRenderTarget,
} from '@vibeglobe/core';
import { Mesh, type MeshBasicNodeMaterial, type Scene } from 'three/webgpu';
import { placeTile } from './eye-relative.js';
import { releaseMesh } from './release-mesh.js';
import { LAYER_RENDER_ORDER, orderLayerMeshes } from './layer-order.js';
import { pickAt } from './layer-picking.js';
import { geometryBytes, LayerModels } from './layer-models.js';
import { LayerAtlas, type AtlasImage } from './layer-atlas.js';
import { FieldWaits, LabelSdf } from './label-sdf.js';
import { FeatureChanges } from './layer-changes.hot.js';
import { buildLayerArrays, rises, type BatchContents, type LayerArrays } from './layer-geometry.js';
import { recolor, reground, rewriteQuads } from './layer-rewrites.js';
import {
  COLOR,
  HEIGHT,
  layerGeometry,
  QUAD_ATTRIBUTES,
  uploadOtherHeights,
  uploadRange,
  type UpdateRange,
} from './layer-mesh.js';
import type { QuadImages } from './layer-geometry.js';
import { createLayerMaterial, setLayerViewport, type LayerShape } from './layer-material.js';
import { setSurfaceMorph } from './surface-material.js';

interface Batch extends BatchContents {
  readonly descriptor: BatchDescriptor;
  /** Features changed since the last frame, rewritten in place when the layout allows. */
  readonly changes: FeatureChanges;
  /** Update ranges handed to three.js, one pool per quad attribute, reused every frame (F378). */
  readonly rangePools: UpdateRange[][];
  capacity: number;
  order: number;
  /** A polygon batch with heights, drawn as solid volumes; set when its mesh is built (KB-285). */
  solid?: boolean;
  visible: boolean;
  dirty: boolean;
  /** The terrain version its heights were taken at (KB-349). */
  grounded: number;
  mesh: Mesh | undefined;
  arrays: LayerArrays | undefined;
}

/** Whether a batch's features stand on the terrain ('clamp-to-ground', 'drape') rather than at absolute altitudes. */
function onGround(batch: Batch): boolean {
  return typeof batch.descriptor.placement === 'string';
}

function shapeOf(batch: Batch): LayerShape {
  const kind = batch.kind;
  if (kind === 'polygon' && batch.solid === true) return 'solid';
  return kind === 'polyline' ? 'line' : kind === 'polygon' || kind === 'circle' ? 'flat' : 'quad';
}

/**
 * The renderer's side of data layers (ADR 0037): batches kept on the CPU as the layers package writes them, rebuilt
 * into meshes on the next frame after a change, and placed eye-relative between the globe and the flat map each
 * frame like surface tiles. Hidden and empty batches draw nothing.
 */
export class LayerBatches implements LayerRenderTarget {
  private readonly batches = new Map<number, Batch>();
  /** The batches and materials again, as arrays: each frame walks them by index, which allocates nothing (F064). */
  private readonly batchList: Batch[] = [];
  private readonly materials = new Map<LayerShape | 'label', MeshBasicNodeMaterial>();
  private readonly materialList: MeshBasicNodeMaterial[] = [];
  /** glTF models (F361), placed with the batches. */
  readonly models: LayerModels;
  private nextId = 1;
  private rebuilds = 0;
  private rangeUploads = 0;
  private uploadedVertices = 0;
  /** Marker images (ADR 0037). */
  private readonly atlas = new LayerAtlas();
  private atlasGeneration = 0;
  /** Label distance fields (F358), created with the first label. */
  private labels: LabelSdf | undefined;
  private readonly waits = new FieldWaits<Batch>();
  /** Asks the engine for another frame: label fields arrived, or work spread over frames goes on (KB-315). */
  contentReady: (() => void) | undefined;
  /** Images and label fields as the geometry builders read them. */
  private readonly images: QuadImages = {
    text: (text, sizePx, font, feature) => this.labelSdf().quad(text, sizePx, font) ?? this.waits.note(feature),
    image: (name) => this.atlas.image(name),
  };
  /** The terrain clamped and draped features stand on, and the version their heights were taken at. */
  private ground: LayerGround | undefined;
  private groundVersion = -1;
  /** The last frame's view, for picking. */
  private lastView: FrameView | undefined;

  constructor(
    private readonly scene: Scene,
    private depthPath: DepthPath,
  ) {
    this.models = new LayerModels(scene);
  }

  /** See {@link LayerRenderTarget}. */
  createBatch(descriptor: BatchDescriptor): BatchHandle {
    const id = this.nextId++;
    const batch: Batch = {
      descriptor,
      kind: descriptor.kind,
      capacity: descriptor.capacity,
      count: 0,
      order: 0,
      visible: true,
      dirty: true,
      grounded: -1,
      changes: new FeatureChanges(),
      rangePools: QUAD_ATTRIBUTES.map(() => []),
      attributes: new Map(),
      uniforms: new Map(),
      strings: new Map(),
      geometry: new Map(),
      mesh: undefined,
      arrays: undefined,
    };
    this.batches.set(id, batch);
    this.batchList.push(batch);
    return { id };
  }

  /** See {@link LayerRenderTarget}. */
  growBatch(handle: BatchHandle, capacity: number): void {
    const batch = this.get(handle);
    batch.capacity = Math.max(batch.capacity, capacity);
  }

  /** See {@link LayerRenderTarget}. */
  writeRange(
    handle: BatchHandle,
    attribute: BatchAttribute,
    first: number,
    count: number,
    data: Float64Array | Float32Array | Uint32Array,
  ): void {
    const batch = this.get(handle);
    const components = ATTRIBUTE_COMPONENTS[attribute];
    let values = batch.attributes.get(attribute);
    const needed = Math.max(batch.capacity, first + count) * components;
    if (!values || values.length < needed) {
      const grown = new Float64Array(needed);
      if (values) grown.set(values);
      values = grown;
      batch.attributes.set(attribute, values);
    }
    for (let i = first * components; i < (first + count) * components; i++) values[i] = data[i] ?? 0;
    this.changed(batch, first, first + count, attribute === 'color' || attribute === 'opacity');
  }

  /** See {@link LayerRenderTarget}. */
  writeStrings(
    handle: BatchHandle,
    channel: BatchStringChannel,
    first: number,
    count: number,
    values: readonly string[],
  ): void {
    const batch = this.get(handle);
    const strings = batch.strings.get(channel) ?? [];
    for (let i = first; i < first + count; i++) strings[i] = values[i] ?? '';
    batch.strings.set(channel, strings);
    this.changed(batch, first, first + count);
  }

  /** See {@link LayerRenderTarget}. */
  writeGeometry(handle: BatchHandle, feature: number, geometry: FeatureGeometry): void {
    const batch = this.get(handle);
    batch.geometry.set(feature, geometry);
    rebuildLater(batch);
  }

  /** See {@link LayerRenderTarget}. */
  setUniform(handle: BatchHandle, attribute: BatchAttribute, value: Float64Array | undefined): void {
    const batch = this.get(handle);
    const current = batch.uniforms.get(attribute);
    // The layers send layer-wide values again as the zoom changes: an unchanged one rebuilds nothing (F378).
    if (value ? current !== undefined && sameValues(current, value) : current === undefined) return;
    if (value) batch.uniforms.set(attribute, Float64Array.from(value));
    else batch.uniforms.delete(attribute);
    rebuildLater(batch);
  }

  /** See {@link LayerRenderTarget}. */
  setCount(handle: BatchHandle, count: number): void {
    const batch = this.get(handle);
    if (count === batch.count) return;
    const previous = batch.count;
    batch.count = count;
    // Features appended within the room a quad batch reserved are written in place (F372); fewer features rebuild it.
    if (count > previous) this.changed(batch, previous, count);
    else rebuildLater(batch);
  }

  /** See {@link LayerRenderTarget}. */
  stats(): { rebuilds: number; rangeUploads: number; uploadedVertices: number; labelFields: object } {
    // `labelFields`: label distance fields generated in the worker and on the calling thread (F358).
    const { rebuilds, rangeUploads, uploadedVertices } = this;
    return { rebuilds, rangeUploads, uploadedVertices, labelFields: { ...this.labels?.generated } };
  }

  /**
   * Records a change to features [first, end): a quad batch whose buffers hold them rewrites only those (F376, F377),
   * and so does a line or flat polygon batch for a change of `color` alone (KB-350); anything else is rebuilt on the
   * next frame.
   */
  private changed(batch: Batch, first: number, end: number, color = false): void {
    touchBatch(batch);
    const shape = shapeOf(batch);
    const held =
      shape === 'quad'
        ? end * 4 <= (batch.arrays?.vertices ?? -1)
        : color && shape !== 'solid' && end < (batch.arrays?.starts?.length ?? 0);
    if (!batch.dirty && held) batch.changes.mark(first, end);
    else batch.dirty = true;
  }

  /** See {@link LayerRenderTarget}. */
  setOrder(handle: BatchHandle, order: number): void {
    const batch = this.get(handle);
    batch.order = order;
    if (batch.mesh) batch.mesh.renderOrder = LAYER_RENDER_ORDER + order;
    orderLayerMeshes(this.scene.children, this.batchList);
  }

  /** See {@link LayerRenderTarget}. */
  setVisible(handle: BatchHandle, visible: boolean): void {
    this.get(handle).visible = visible;
  }

  /** See {@link LayerRenderTarget}. */
  release(handle: BatchHandle): void {
    const batch = this.batches.get(handle.id);
    if (!batch) return;
    this.disposeMesh(batch);
    this.batches.delete(handle.id);
    this.batchList.splice(this.batchList.indexOf(batch), 1);
  }

  /** Sets the terrain clamped and draped features take their heights from (ADR 0037). */
  setGround(ground: LayerGround): void {
    this.ground = ground;
    this.groundVersion = -1;
  }

  /** Registers or replaces a marker image by name (the `icon` channel names it); markers using it redraw. */
  addImage(name: string, image: unknown): void {
    this.atlas.addImage(name, image as AtlasImage);
    for (const batch of this.batches.values()) if (batch.kind === 'marker') batch.dirty = true;
  }

  /** See {@link LayerRenderTarget}: measured as the label fields are drawn. */
  measureText(text: string, sizePx: number): { widthPx: number; heightPx: number } {
    return this.labelSdf().measure(text, sizePx, '');
  }

  /** See {@link LayerRenderTarget}: label fields generated in the worker are ready. */
  onContentReady(listener: () => void): void {
    this.contentReady = listener;
  }

  /** See {@link LayerRenderTarget}: picked on the CPU against the last drawn frame, features before models. */
  pick(point: { readonly xPx: number; readonly yPx: number }): Promise<number> {
    const view = this.lastView;
    if (!view) return Promise.resolve(0);
    // Features draw over models: a model is picked only where no feature is.
    const id = pickAt(this.batches.values(), view, point.xPx, point.yPx, (batch) => this.groundOf(batch));
    return Promise.resolve(id !== 0 ? id : this.models.pickAt(view, point.xPx, point.yPx));
  }

  /** Meshes held (batches and models), for the resource counters. */
  get meshCount(): number {
    let count = this.models.held().meshes;
    for (const batch of this.batches.values()) if (batch.mesh) count++;
    return count;
  }

  /** Geometry bytes held by the batches and models, for the resource counters (F385: they return after a removal). */
  get gpuBytes(): number {
    let bytes = this.models.held().bytes;
    for (const batch of this.batches.values()) if (batch.mesh) bytes += geometryBytes(batch.mesh.geometry);
    return bytes;
  }

  /** Brings every batch up to date and places it for this frame (call before drawing the scene). */
  place(view: FrameView): void {
    this.lastView = view;
    this.models.place(view);
    this.groundVersion = this.ground?.version() ?? 0;
    if (this.atlas.generation !== this.atlasGeneration) {
      // The atlas started over: every label and marker is drawn into it again.
      this.atlasGeneration = this.atlas.generation;
      for (const batch of this.batchList) if (batch.kind === 'marker') batch.dirty = true;
    }
    // Label fields arrived: the labels waiting for them are rewritten; the atlas started over: labels are rebuilt.
    if (this.labels) this.waits.settle(this.labels, this.rewriteWaiting, this.rebuildLabels);
    const batches = this.batchList;
    for (let i = 0; i < batches.length; i++) {
      const batch = batches[i];
      if (!batch) continue;
      // Finer terrain arrived: a batch in view takes its heights from it again (KB-349).
      if (batch.visible && batch.grounded !== this.groundVersion && onGround(batch)) this.reground(batch);
      if (batch.dirty) this.rebuild(batch);
      else if (!batch.changes.empty) this.rewrite(batch);
      const mesh = batch.mesh;
      if (!mesh || !batch.arrays) continue;
      mesh.visible = batch.visible;
      if (batch.visible) placeTile(mesh, batch.arrays.origin, view);
    }
    // Labels still waiting for their fields, those the rebuilds above asked for included, are content to come: the
    // engine does not go idle before it is drawn (KB-203).
    if (this.labels?.generating) this.contentReady?.();
    // After the rebuilds, which may have created materials.
    for (let i = 0; i < this.materialList.length; i++) {
      const material = this.materialList[i];
      if (!material) continue;
      setSurfaceMorph(material, view.morph);
      setLayerViewport(material, view);
    }
  }

  /**
   * After a device loss: new materials for the new renderer, every mesh rebuilt from the CPU copies, and the atlases in
   * new textures, the old ones carrying the lost renderer's listeners (KB-222).
   */
  restore(depthPath: DepthPath): void {
    this.depthPath = depthPath;
    for (const batch of this.batches.values()) {
      this.disposeMesh(batch);
      batch.dirty = true;
    }
    for (const material of this.materials.values()) material.dispose();
    this.materials.clear();
    this.materialList.length = 0;
    for (const atlas of [this.atlas, this.labels?.atlas]) atlas?.renew();
  }

  /** Releases every batch and material. */
  dispose(): void {
    this.models.dispose();
    this.atlas.dispose();
    this.labels?.dispose();
    for (const batch of this.batches.values()) this.disposeMesh(batch);
    this.batches.clear();
    this.batchList.length = 0;
    for (const material of this.materials.values()) material.dispose();
    this.materials.clear();
    this.materialList.length = 0;
  }

  /** The terrain a batch stands on: none off the ground, and none before the first heights (finer pieces for nothing). */
  private groundOf(batch: Batch): LayerGround | undefined {
    return onGround(batch) && this.groundVersion > 0 ? this.ground : undefined;
  }

  private get(handle: BatchHandle): Batch {
    const batch = this.batches.get(handle.id);
    if (!batch) throw new Error(`Unknown layer batch ${String(handle.id)}`);
    return batch;
  }

  private labelSdf(): LabelSdf {
    if (!this.labels) {
      this.labels = new LabelSdf();
      this.labels.onReady(() => this.contentReady?.());
    }
    return this.labels;
  }

  /** The material of a batch: labels have their own, over the label fields. */
  private material(batch: Batch): MeshBasicNodeMaterial {
    const key = batch.kind === 'label' ? 'label' : shapeOf(batch);
    let material = this.materials.get(key);
    if (!material) {
      material =
        key === 'label'
          ? createLayerMaterial('quad', this.depthPath, undefined, this.labelSdf().atlas.texture)
          : createLayerMaterial(key, this.depthPath, this.atlas.texture);
      this.materials.set(key, material);
      this.materialList.push(material);
    }
    return material;
  }

  /**
   * Stands a batch on the terrain known now without building it again (KB-349): lines and polygons by their heights
   * alone, quads rewritten in place; a line or polygon built before any terrain, in pieces too long, is rebuilt.
   */
  private reground(batch: Batch): void {
    batch.grounded = this.groundVersion;
    const { arrays, mesh } = batch;
    const ground = this.groundOf(batch);
    if (batch.dirty || !arrays || !mesh || !ground) return;
    if (!arrays.starts) return this.changed(batch, 0, batch.count);
    if (!arrays.sources) return rebuildLater(batch);
    reground(arrays, arrays.sources, ground);
    uploadRange(batch.rangePools, mesh.geometry, HEIGHT, 0, arrays.vertices);
    uploadOtherHeights(mesh.geometry, arrays);
  }

  /**
   * Rewrites the changed features of a batch and uploads only their vertices, one upload per run of consecutive
   * features (F376–F378, KB-350); rebuilds the batch when its arrays do not hold them.
   */
  private rewrite(batch: Batch): void {
    this.rewriting = this.waits.current = batch;
    const ok = batch.changes.drain(this.rewriteRun);
    this.rewriting = this.waits.current = undefined;
    if (!ok) this.rebuild(batch);
  }

  /** For {@link FieldWaits.settle}, created once: a closure made each frame would allocate (F064). */
  private readonly rewriteWaiting = (batch: Batch, feature: number): void => this.changed(batch, feature, feature + 1);
  private readonly rebuildLabels = (): void => {
    for (const batch of this.batchList) if (batch.kind === 'label') batch.dirty = true;
  };

  /** The batch {@link LayerBatches.rewrite} drains, for {@link LayerBatches.rewriteRun}. */
  private rewriting: Batch | undefined;

  /** Rewrites and uploads one run [first, end) of the batch being rewritten; false when the batch must be rebuilt. */
  private readonly rewriteRun = (first: number, end: number): boolean => {
    const batch = this.rewriting;
    const arrays = batch?.arrays;
    const mesh = batch?.mesh;
    if (!batch || !arrays || !mesh) return false;
    let from = first * 4;
    let to = end * 4;
    if (arrays.starts) {
      // A line or polygon: only its colors changed.
      if (!recolor(batch, arrays, first, end)) return false;
      from = arrays.starts[first] ?? 0;
      to = arrays.starts[end] ?? 0;
      uploadRange(batch.rangePools, mesh.geometry, COLOR, from, to);
    } else {
      if (!rewriteQuads(batch, arrays, first, end, this.images, this.groundOf(batch))) return false;
      for (let i = 0; i < QUAD_ATTRIBUTES.length; i++) uploadRange(batch.rangePools, mesh.geometry, i, from, to);
    }
    this.rangeUploads++;
    this.uploadedVertices += to - from;
    return true;
  };

  private rebuild(batch: Batch): void {
    batch.dirty = false;
    batch.grounded = this.groundVersion;
    batch.changes.clear();
    this.rebuilds++;
    this.disposeMesh(batch);
    batch.solid = batch.kind === 'polygon' && rises(batch);
    this.waits.current = batch;
    const arrays = buildLayerArrays(batch, this.images, this.groundOf(batch));
    this.waits.current = undefined;
    batch.arrays = arrays;
    if (!arrays) return;
    const mesh = new Mesh(layerGeometry(arrays, shapeOf(batch) === 'quad'), this.material(batch));
    mesh.matrixAutoUpdate = false;
    mesh.matrixWorldAutoUpdate = false;
    mesh.frustumCulled = false;
    mesh.renderOrder = LAYER_RENDER_ORDER + batch.order;
    batch.mesh = mesh;
    this.scene.add(mesh);
    orderLayerMeshes(this.scene.children, this.batchList);
  }

  private disposeMesh(batch: Batch): void {
    if (!batch.mesh) return;
    releaseMesh(this.scene, batch.mesh);
    batch.mesh = undefined;
  }
}
