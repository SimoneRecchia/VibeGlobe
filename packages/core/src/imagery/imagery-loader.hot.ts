// SPDX-License-Identifier: PolyForm-Noncommercial-1.0.0. Copyright Simone Recchia. Free for noncommercial use;
// commercial use needs a license from the owner: https://github.com/SimoneRecchia/VibeGlobe/blob/main/COMMERCIAL.md
/**
 * @hotpath Every visible tile is wanted and every queued request dispatched through here each frame (`want`,
 * `scheduleRequests`, `drainUploads`); records live in typed arrays and nothing is allocated per frame (ADR 0018).
 * @benchmark packages/core/src/globe/frame-allocation.test.ts
 */
import type { RamTier } from '../cache/ram-tier.js';
import type { Attribution } from './credits.js';
import { SLOW_LINK_BPS } from '../scheduler/bandwidth.js';
import type { Residency } from '../cache/residency.hot.js';
import { UPLOAD_REFUSED, UploadQueue } from '../cache/upload-queue.hot.js';
import {
  createFailureDecision,
  decideAfterResult,
  FAILURE_ABORTED,
  FAILURE_NO_DATA,
  FAILURE_TRANSIENT,
} from '../scheduler/failure-policy.js';
import { NO_SLOT, type HostOptions, type NetworkPool, type NetworkPoolClient } from '../scheduler/network-pool.js';
import { PriorityHeap } from '../scheduler/priority-heap.hot.js';
import type { DecodedTile, TileRequest, TransportResult } from '../scheduler/types.js';
import type { TileErrorReason } from '../globe/types.js';
import { messageOf } from '../globe/errors.js';
import type { Observability } from '../diagnostics/observability.js';
import { WorkerTaskError, type WorkerPool, type WorkerTaskOutcome } from '../scheduler/worker-pool-types.js';
import { coveredTiles, LOAD_ALL, LOAD_KEEP_IN_MEMORY, LOAD_PREFETCH, type TileSource } from './imagery-source.js';
import type { TileCoord } from '../tiling/tile-key.js';
import {
  DEAD,
  DECODED,
  DECODING,
  FAILED,
  LOADING,
  NO_DATA,
  QUEUED,
  READY,
  TileTable,
  UNLOADED,
  type TileRecord,
} from './tile-table.js';

/** Priority keys of visible tiles (ADR 0007 class 1) start here: lower keys are the pinned base's. */
export const VISIBLE_CLASS = 1024;
/**
 * Priority keys of a visible tile's cover, its ancestor a few levels up while its layer shows nothing finer there, and
 * of the coarser ancestors requested with it (KB-305): after the pinned base, before every visible tile, so a layer is
 * never missing over new ground for long.
 */
export const COVER_CLASS = VISIBLE_CLASS - 64;
/** Priority keys of prefetched tiles start here, after every visible tile (ADR 0007). */
export const PREFETCH_CLASS = 4 * 1024;
/** The class of a flight's destination tiles (F286): after every visible tile, before prefetch. */
export const PRELOAD_CLASS = 2 * 1024;
/** Visible tiles per frame whose neighbors are prefetched; more are rare and simply not ringed. */
const RING_CAPACITY = 1024;

/** Runs an inline decode, turning an exception into the failure a worker task reports for bytes it cannot decode. */
function runInline(run: () => DecodedTile): WorkerTaskOutcome {
  try {
    return { ok: true, output: run() };
  } catch (error) {
    return { ok: false, error: new WorkerTaskError('task-failed', messageOf(error), 'undecodable') };
  }
}

/**
 * What {@link ImageryLoader.want} returns for a tile whose bytes are in hand (decoding or waiting for its upload): it
 * arrives within a few frames, so its ancestors need not be requested.
 */
export const ARRIVING = -2;

/** Frames a request in flight survives without being wanted before its consumer leaves (ADR 0007). */
const UNWANTED_FRAMES = 2;
/** Decodes that fail for a reason other than the bytes (worker crash, timeout) are retried this often, backing off. */
const MAX_DECODE_RETRIES = 3;
/**
 * Rounds of attempts a tile that failed for a transient reason or with corrupt bytes gets again, each once its source
 * answers, per session (ADR 0046, amending KB-162's one round and F112's quarantine).
 */
const MAX_ROUNDS = 3;
/**
 * A source stable again gives every tile its rounds back (ADR 0046, open question 33): this many network successes in
 * a row, or a success this long after its last failure, so long flapping faults never leave a tile on its ancestor.
 */
const STABLE_SUCCESSES = 20;
const STABLE_MS = 30_000;
/** `retries` of a dead tile with rounds left, waiting for its source to answer again. */
const AWAITING_SOURCE = -1;
/** `retries` of a tile out of rounds after transient failures: it waits for the source to be stable again. */
const OUT_OF_ROUNDS = -2;
/**
 * `roundSuccesses` of a waiting tile whose source answered other tiles during its round (KB-204): no outage hid it, so
 * the source's next answer does not give it a fresh round, only the source being stable again; health checks still
 * request it, so a view where nothing else loads still finds the source stable.
 */
const NEEDS_STABLE = -1;
/**
 * The source's health check while such tiles wait and nothing else answers: one of them is requested once, without
 * retries and without using one of its rounds, after this long, the wait doubling up to {@link PROBE_MAX_MS}; its
 * answer gives every waiting tile its round (ADR 0046).
 */
const PROBE_MS = 10_000;
const PROBE_MAX_MS = 300_000;
/** `retries` of a health-check request: beyond every policy's maximum, so it is never retried. */
const PROBING = Number.POSITIVE_INFINITY;
const DECODE_RETRY_MS = 500;
/** A tile the GPU budget refused waits this long before it is tried again (no re-decoding every frame). */
const REFUSED_RETRY_MS = 1000;
/** Queued tiles of full hosts a dispatch steps over before it gives up for this pass. */
const MAX_HOST_SKIPS = 32;

/**
 * How a tile's bytes are decoded: a worker task by name and input, or `run`, a pure function the loader calls on the
 * main thread between frames (a third-party terrain decoder, ADR 0027), its exception a decode failure.
 */
export interface DecodeTask {
  readonly task: string;
  readonly input: unknown;
  readonly run?: () => DecodedTile;
}

/** A decoded tile waiting for its upload, tagged with its record. */
interface PendingUpload extends DecodedTile {
  slot: number;
}

/** The memory an engine instance's loaders share (ADR 0007): GPU residency and the RAM tier, both keyed by handle. */
export interface TileMemory {
  readonly residency: Residency;
  readonly ram: RamTier;
  /** The current frame number, shared by every loader: what a frame touches or draws is not evicted in it. */
  frame(): number;
}

/** What a loader needs from the engine; core stays DOM-free (ADR 0011). */
export interface ImageryLoaderOptions {
  readonly source: TileSource;
  /**
   * The worker task that decodes a tile's bytes and its input (imagery: `decode-image` or `transcode-ktx2`; terrain:
   * `decode-terrain`). The bytes are transferred to the worker.
   */
  decodeTask(bytes: ArrayBuffer, contentType: string, coord: TileCoord): DecodeTask;
  /** Receives every decoded tile with its coordinates before it queues for upload (terrain metadata, F128). */
  onDecoded?(coord: TileCoord, tile: DecodedTile): void;
  readonly network: NetworkPool;
  readonly workers: WorkerPool;
  readonly memory: TileMemory;
  /** Texture handles of this loader are `handleBase + record slot`; they key the GPU residency and the RAM tier. */
  readonly handleBase: number;
  /** Tiles at this level and coarser form the pinned base (-1: none): loaded first, never evicted (F084). */
  readonly pinnedLevel: number;
  /**
   * The eight neighbors of every visible tile are wanted at the prefetch class while the source prefetches (F284);
   * the engine's layers set it, a loader driven tile by tile (tests) leaves it off.
   */
  readonly prefetchRing?: boolean;
  /** Traces and debug messages of tiles and requests (F120, F121); none when absent. */
  readonly observability?: Observability;
  uploadTexture(handle: number, tile: DecodedTile): void;
  releaseTexture(handle: number): void;
  /** Asks for a frame: something arrived that changes the picture or the queue. */
  requestFrame(): void;
  /** A tile failed for good: its bytes were corrupt, or its retries ran out (F112). Its ancestors stay drawn. */
  tileError(source: TileSource, level: number, x: number, y: number, reason: TileErrorReason): void;
  now(): number;
  setTimer(callback: () => void, delayMs: number): unknown;
  random(): number;
}

/** Counters of one loader, summed into `Globe.imageryStats()`. */
export interface ImageryLoaderStats {
  queued: number;
  loading: number;
  decoding: number;
  ready: number;
  failed: number;
  noData: number;
  requested: number;
  uploads: number;
  uploadMsLastFrame: number;
  uploadBytesLastFrame: number;
  uploadsPending: number;
  pinnedSettled: number;
  pinnedTotal: number;
}

/**
 * Loads the tiles of one imagery source for one engine instance (M3 plan §2.3): the frame says which tiles it wants
 * and how urgently; the loader queues them by priority, fetches through the page-wide network pool (or takes the bytes
 * from the RAM tier), decodes in the worker pool and uploads within the per-frame budget into the GPU residency. Wanted
 * tiles that stop being wanted leave the queue at once and release their request after {@link UNWANTED_FRAMES}
 * frames. The pinned base loads before anything else and is never evicted. Lookups and per-frame work allocate
 * nothing; a record, a request and its callbacks are allocated once per tile.
 */
export class ImageryLoader implements NetworkPoolClient {
  private readonly table: TileTable;
  private readonly heap = new PriorityHeap(256, 1024);
  /** Records loading or decoding, checked each frame for being still wanted. */
  private readonly active: TileRecord[] = [];
  /** Slots a dispatch stepped over because their host was full, put back when it ends. */
  private readonly skippedSlots = new Int32Array(MAX_HOST_SKIPS);
  /** Queued slots no frame wanted, removed after the scan of the queue. */
  private dropSlots = new Int32Array(64);
  private readonly uploads: UploadQueue<PendingUpload>;
  private readonly decision = createFailureDecision();
  private readonly hosts = new Map<string, number>();
  private readonly removeClient: () => void;
  private readonly pinnedTotal: number;
  /** The pinned tiles, level, column and row each (F084, F634). */
  private readonly pinnedTiles: Int32Array;
  private readonly hostOptions: HostOptions;
  /** The source's rate group in the network pool, -1 without a declared rate. */
  private readonly rateIndex: number;
  private pinnedSettled = 0;
  /** False while the base is not drawn (a hidden layer, a flat relief): nothing loads or waits for it (KB-293, KB-294). */
  private pinnedWanted = true;
  /**
   * Tiles dead from transient failures or corrupt bytes with rounds left (`retries` -1): they get a fresh round after
   * the source's next network success, which a health check of one of them asks for when nothing else loads (ADR 0046).
   */
  private outageDead = 0;
  /** The source's network successes since its last transient failure, that failure's time, and whether rounds were given back since. */
  private successStreak = 0;
  /** Every network success of the source, to tell whether it answered during a tile's round (KB-204). */
  private networkSuccesses = 0;
  private lastFailureMs = Number.NEGATIVE_INFINITY;
  private roundsRestored = true;
  /** The wait of the next health check, and the token that cancels the previous one. */
  private probeMs = PROBE_MS;
  private probeToken = 0;
  private probeArmed = false;
  /** The source's loading features this frame (`LOAD_*`). */
  private flags = LOAD_ALL;
  /** Visible tiles wanted this frame (level, x, y, key), whose neighbors are prefetched (F284). */
  private readonly ring = new Float64Array(4 * RING_CAPACITY);
  private ringCount = 0;
  private readonly evictKey = new Float64Array(1);
  private frame = 0;
  private requested = 0;
  private destroyed = false;
  /** 2 while a high-DPI source's `@2x` tiles are wanted (F241). */
  pixelRatio = 1;
  /** True while the camera moves fast: nothing beyond the view loads (F287, F288). */
  prefetchPaused = false;
  /**
   * While positive (a flight runs), a visible tile is requested only once it has been wanted in every frame for this
   * long, milliseconds: tiles a moving view shows for a moment never load (F287). Its ancestors stand in meanwhile.
   */
  settleMs = 0;
  /**
   * Levels below a visible tile's own that a fast camera requests it from, 0 at rest (F288, F713): the finer levels are
   * only looked up, so tiles already on the GPU keep drawing while nothing finer loads.
   */
  motionLevels = 0;
  /** Surface levels finer than the source's tiles: 1 for tiles of 512 texels, which serve the next level (F240). */
  levelShift = 0;

  constructor(private readonly options: ImageryLoaderOptions) {
    const { tiling, minLevel } = options.source;
    // The pinned tiles: every tile of levels 0 to the pinned level, or of a source that starts deeper, those of its
    // first levels within its coverage (F634).
    const pinned: number[] = [];
    const keys = new Set<string>();
    for (let level = Math.max(0, minLevel); level <= options.pinnedLevel; level++) {
      const pin = (x: number, y: number): void => {
        pinned.push(level, x, y);
        keys.add(`${String(level)}/${String(x)}/${String(y)}`);
      };
      if (minLevel > 0) coveredTiles(options.source, level, pin);
      else
        for (let y = 0; y < tiling.rootTilesY * 2 ** level; y++)
          for (let x = 0; x < tiling.rootTilesX * 2 ** level; x++) pin(x, y);
    }
    this.pinnedTiles = Int32Array.from(pinned);
    this.table = new TileTable(
      tiling.rootTilesX,
      options.pinnedLevel,
      minLevel > 0 ? (level, x, y) => keys.has(`${String(level)}/${String(x)}/${String(y)}`) : undefined,
    );
    this.pinnedTotal = pinned.length / 3;
    const { maxRequestsPerHost, multiplexed, maxRequestsPerSecond } = options.source;
    this.hostOptions = {
      ...(maxRequestsPerHost === undefined ? {} : { maxInFlight: maxRequestsPerHost }),
      ...(multiplexed === undefined ? {} : { multiplexed }),
    };
    // The source's declared rate holds over all its hosts and leaves other sources on them alone (F222, KB-109).
    this.rateIndex = maxRequestsPerSecond === undefined ? -1 : options.network.registerRate(maxRequestsPerSecond);
    this.uploads = new UploadQueue<PendingUpload>({ upload: (tile, measuredMs) => this.upload(tile, measuredMs) });
    this.removeClient = options.network.addClient(this);
  }

  /**
   * Whether the source prefetches now: its `loadingFlags` allow it (F284, F285), the camera does not move fast (F287)
   * and the link is not slow, so prefetch never holds back visible tiles there (F302); tiles beyond the view load only
   * then.
   */
  get prefetching(): boolean {
    if (this.prefetchPaused || (this.flags & LOAD_PREFETCH) === 0) return false;
    return !(this.options.network.bandwidth.bitsPerSecond < SLOW_LINK_BPS);
  }

  /** Whether the source loads a flight's destination ahead: its `loadingFlags` allow prefetch (F285, F286). */
  get preloading(): boolean {
    return (this.flags & LOAD_PREFETCH) !== 0;
  }

  /** True once every pinned tile is on the GPU or known to have no data: refinement may begin (F084). */
  get pinnedComplete(): boolean {
    return !this.pinnedWanted || this.pinnedSettled >= this.pinnedTotal;
  }

  /**
   * True while any wanted tile is queued, in flight, decoding or waiting for its upload; requests the source holds
   * until connectivity returns do not count (KB-194).
   */
  get busy(): boolean {
    const held = this.options.source.heldRequests?.() ?? 0;
    return this.heap.size > 0 || this.active.length > held || this.uploads.size > 0;
  }

  /**
   * Starts a frame: tiles not wanted again from now on leave the queue at {@link ImageryLoader.endFrame}. The pinned
   * base is wanted ahead of every visible tile (ADR 0007 class 0) while `pinned`, its layer drawn.
   */
  beginFrame(pinned = true): void {
    this.frame++;
    this.flags = this.options.source.loadingFlags?.() ?? LOAD_ALL;
    this.ringCount = 0;
    this.pinnedWanted = pinned;
    if (!pinned) return;
    const tiles = this.pinnedTiles;
    for (let i = 0; i < tiles.length; i += 3) {
      const level = tiles[i] ?? 0;
      this.want(level, tiles[i + 1] ?? 0, tiles[i + 2] ?? 0, level);
    }
  }

  /**
   * Wants a tile this frame with a priority key (lower first). Returns the texture handle when the tile is on the GPU,
   * {@link ARRIVING} when its bytes are being decoded or uploaded, else -1. A tile with no data or a permanent failure returns -1 forever and is never requested again.
   * `ringNeighbors` false leaves a visible tile's neighbors out of the prefetch ring (a tile in full fog, F574).
   */
  want(level: number, x: number, y: number, priority: number, ringNeighbors = true): number {
    const record = this.table.recordFor(level, x, y);
    // The pinned base keeps its class-0 key (its level) when visible tiles also want it, and a tile wanted twice in a
    // frame keeps the lower key: otherwise a visible tile could sit above a pinned one that has to load first (KB-067).
    const previous = this.table.priorities[record.slot] ?? Infinity;
    if (record.pinned) priority = level;
    else if (record.wantedFrame === this.frame && previous < priority) priority = previous;
    if (record.wantedFrame < this.frame - 1) this.table.wantedSince[record.slot] = this.options.now();
    record.wantedFrame = this.frame;
    if (
      ringNeighbors &&
      priority >= VISIBLE_CLASS &&
      priority < VISIBLE_CLASS + 1024 &&
      this.ringCount < RING_CAPACITY
    ) {
      const at = 4 * this.ringCount++;
      this.ring[at] = level;
      this.ring[at + 1] = x;
      this.ring[at + 2] = y;
      this.ring[at + 3] = priority;
    }
    const handle = this.options.handleBase + record.slot;
    // A tile whose cache headers ran out is requested again, even from the RAM tier (F260).
    if (this.stale(record)) this.expire(record);
    const state = record.state;
    if (state === READY) {
      this.options.memory.residency.touch(handle, this.options.memory.frame());
      return handle;
    }
    const priorities = this.table.priorities;
    priorities[record.slot] = priority;
    // A tile backing off after a failure is wanted again once eligible: from its RAM copy when it has one.
    const retry = state === FAILED && this.options.now() >= (this.table.eligibleAt[record.slot] ?? 0);
    if (state === UNLOADED && this.unsettled(record.slot, priority)) return -1;
    if (state === UNLOADED || retry) {
      const cached = this.options.memory.ram.get(handle);
      if (cached) {
        this.active.push(record);
        this.decode(record, cached.bytes.slice(0), cached.contentType);
        return ARRIVING;
      } else {
        record.state = QUEUED;
        this.heap.pushAt(record.slot, priorities, record.slot);
      }
    } else if (state === DECODING || state === DECODED) {
      return ARRIVING;
    } else if (state === QUEUED) {
      this.heap.updateAt(record.slot, priorities, record.slot);
    }
    return -1;
  }

  /** Whether a flight holds back the visible tile in `slot` because it has not been wanted for long enough (F287). */
  private unsettled(slot: number, priority: number): boolean {
    if (this.settleMs <= 0 || priority < COVER_CLASS || priority >= PRELOAD_CLASS) return false;
    return this.options.now() - (this.table.wantedSince[slot] ?? 0) < this.settleMs;
  }

  /** The handle of a resident tile, without marking it used (elevation queries); -1 when it is not resident. */
  peekHandle(level: number, x: number, y: number): number {
    const record = this.table.find(level, x, y);
    return record?.state === READY ? this.options.handleBase + record.slot : -1;
  }

  /** {@link ImageryLoader.peekHandle} for a tile known to lie in the pyramid (elevation queries, F144). */
  peekInside(level: number, x: number, y: number): number {
    const record = this.table.findInside(level, x, y);
    return record?.state === READY ? this.options.handleBase + record.slot : -1;
  }

  /** The credit of the tile alone under a texture handle (an offline package's, KB-189), if its response gave one. */
  attributionOf(handle: number): Attribution | undefined {
    return this.table.bySlot[handle - this.options.handleBase]?.attribution;
  }

  /** The tile uploaded under a texture handle of this loader. */
  coordOf(handle: number): TileCoord | undefined {
    return this.table.bySlot[handle - this.options.handleBase]?.coord;
  }

  /** True for a tile whose source could not tell yet whether it exists, the last time it was asked (F128). */
  availabilityUnknown(level: number, x: number, y: number): boolean {
    return this.table.find(level, x, y)?.availabilityUnknown ?? false;
  }

  /** True for a tile known to have no data (404, outside coverage): it never arrives. */
  noData(level: number, x: number, y: number): boolean {
    return this.table.find(level, x, y)?.state === NO_DATA;
  }

  /**
   * True while a tile cannot come from this source: no data, failed for good, or backing off after a failure until its
   * next try (a source chain then takes it from the next source, F247, F248).
   */
  unavailable(level: number, x: number, y: number): boolean {
    const record = this.table.find(level, x, y);
    if (!record) return false;
    const state = record.state;
    if (state === NO_DATA || state === DEAD) return true;
    return state === FAILED && this.options.now() < (this.table.eligibleAt[record.slot] ?? 0);
  }

  /** True for a tile that failed for good (corrupt, or its retries ran out). */
  failed(level: number, x: number, y: number): boolean {
    return this.table.find(level, x, y)?.state === DEAD;
  }

  /** The texture handle of a tile on the GPU, or -1; does not want it, but keeps it resident this frame. */
  readyHandle(level: number, x: number, y: number): number {
    const record = this.table.find(level, x, y);
    if (record?.state === READY && this.stale(record)) this.expire(record);
    if (record?.state !== READY) return -1;
    const handle = this.options.handleBase + record.slot;
    this.options.memory.residency.touch(handle, this.options.memory.frame());
    return handle;
  }

  /** Records that a frame draws the texture under `handle`: it is not evicted in this frame. */
  markDrawn(handle: number): void {
    this.options.memory.residency.markDrawn(handle, this.options.memory.frame());
  }

  /** Ends a frame: drops what is no longer wanted, starts requests and uploads decoded tiles within the budget. */
  endFrame(): void {
    this.scheduleRequests();
    this.drainUploads();
  }

  /** Drops what the frame no longer wants and starts the best queued requests (the scheduling phase, F118). */
  scheduleRequests(): void {
    if (this.options.prefetchRing === true && this.prefetching) this.prefetchRing();
    this.dropUnwanted();
    while (this.heap.size > 0 && this.dispatchOne() !== 0);
  }

  /** Uploads decoded tiles within the per-frame budget (the upload phase, F118). */
  drainUploads(): void {
    // A tile uploaded now is drawn from the next frame on; one still waiting needs another frame too.
    if (this.uploads.drain() > 0 || this.uploads.size > 0) this.options.requestFrame();
  }

  /** The GPU residency evicted the texture of a slot: its tile can be loaded again, from RAM if still there. */
  evicted(slot: number): void {
    const record = this.table.bySlot[slot];
    if (!record) return;
    this.options.releaseTexture(this.options.handleBase + slot);
    record.state = UNLOADED;
    this.observe(record, 'tile', 'evicted');
  }

  /** NetworkPoolClient: the best queued priority (one queue for every host). */
  bestQueuedPriority(): number {
    const slot = this.heap.peek();
    return slot < 0 ? Infinity : (this.table.priorities[slot] ?? Infinity);
  }

  /** NetworkPoolClient: a slot freed up; start the best queued request. */
  grant(): boolean {
    return this.dispatchOne() === 1;
  }

  /** Tiles uploaded so far, read without allocating (each frame, by data layers on the terrain: ADR 0037). */
  get uploadedCount(): number {
    return this.uploads.uploadedCount;
  }

  /** Adds this loader's counters to `out`. */
  addStats(out: ImageryLoaderStats): void {
    out.queued += this.heap.size;
    for (const record of this.table.bySlot) {
      if (record.state === LOADING) out.loading++;
      else if (record.state === DECODING || record.state === DECODED) out.decoding++;
      else if (record.state === READY) out.ready++;
      else if (record.state === FAILED || record.state === DEAD) out.failed++;
      else if (record.state === NO_DATA) out.noData++;
    }
    out.requested += this.requested;
    out.uploads += this.uploads.uploadedCount;
    out.uploadMsLastFrame += this.uploads.lastDrainMs;
    out.uploadBytesLastFrame += this.uploads.lastDrainBytes;
    out.uploadsPending += this.uploads.size;
    out.pinnedSettled += this.pinnedSettled;
    out.pinnedTotal += this.pinnedTotal;
  }

  /**
   * Forgets every tile of the source (a new package version, a mode that reaches tiles it could not, KB-PT-19): requests
   * and decodes in progress are cancelled, GPU textures and RAM copies released, no-data and failure marks cleared,
   * so the tiles the next frames want load again from the source. With `missingOnly`, only the no-data marks go, the
   * tiles drawn stay (a miss of offline-only mode, KB-158).
   */
  reload(missingOnly = false): void {
    if (missingOnly) {
      for (const record of this.table.bySlot)
        if (record.state === NO_DATA) {
          record.state = UNLOADED;
          record.missing = false;
        }
      this.options.requestFrame();
      return;
    }
    const { residency, ram } = this.options.memory;
    for (const record of this.table.bySlot) {
      const handle = this.options.handleBase + record.slot;
      if (record.state === QUEUED) this.heap.remove(record.slot);
      else this.cancel(record);
      if (record.state === READY && residency.release(handle)) this.options.releaseTexture(handle);
      ram.delete(handle);
      record.state = UNLOADED;
      record.retries = 0;
      record.rounds = 0;
      record.availabilityUnknown = false;
      record.missing = false;
      record.settled = false;
    }
    this.active.length = 0;
    this.pinnedSettled = 0;
    this.outageDead = 0;
    this.probeToken++;
    this.probeArmed = false;
    this.successStreak = 0;
    this.lastFailureMs = Number.NEGATIVE_INFINITY;
    this.roundsRestored = true;
    this.options.requestFrame();
  }

  /** True for a tile whose cache headers no longer allow reusing it (F260). */
  private stale(record: TileRecord): boolean {
    return record.freshUntilMs !== Infinity && this.options.now() >= record.freshUntilMs;
  }

  /** Drops a stale tile from the GPU and the RAM tier, so wanting it requests it again; its ancestors show meanwhile. */
  private expire(record: TileRecord): void {
    const handle = this.options.handleBase + record.slot;
    if (record.state === READY) {
      if (this.options.memory.residency.release(handle)) this.options.releaseTexture(handle);
      record.state = UNLOADED;
    }
    this.options.memory.ram.delete(handle);
    record.freshUntilMs = Infinity;
  }

  /** Cancels everything in flight; the textures are released by the renderer. */
  destroy(): void {
    this.destroyed = true;
    this.removeClient();
    for (const record of this.active) this.cancel(record);
    this.active.length = 0;
    this.uploads.clear(closeImage);
  }

  /**
   * Wants the eight neighbors of every visible tile at the prefetch class, in the visible tiles' order (F284): the ring
   * just outside the view loads after everything in it.
   */
  private prefetchRing(): void {
    const { rootTilesX, rootTilesY } = this.options.source.tiling;
    const count = this.ringCount;
    for (let i = 0; i < count; i++) {
      const at = 4 * i;
      const level = this.ring[at] ?? 0;
      const x = this.ring[at + 1] ?? 0;
      const y = this.ring[at + 2] ?? 0;
      const key = PREFETCH_CLASS + (this.ring[at + 3] ?? 0) - VISIBLE_CLASS;
      const columns = rootTilesX * 2 ** level;
      const rows = rootTilesY * 2 ** level;
      for (let dy = -1; dy <= 1; dy++) {
        const ny = y + dy;
        if (ny < 0 || ny >= rows) continue;
        for (let dx = -1; dx <= 1; dx++)
          if (dx !== 0 || dy !== 0) this.want(level, (x + dx + columns) % columns, ny, key);
      }
    }
  }

  private dropUnwanted(): void {
    // Queued tiles nobody wanted this frame leave the queue now (ADR 0007): the queue's records, not every record the
    // table ever held, so the cost follows the queue rather than the session's length.
    const heap = this.heap;
    let dropped = 0;
    if (this.dropSlots.length < heap.size) this.dropSlots = new Int32Array(2 * heap.size);
    for (let i = 0; i < heap.size; i++) {
      const slot = heap.at(i);
      if (this.table.bySlot[slot]?.wantedFrame !== this.frame) this.dropSlots[dropped++] = slot;
    }
    for (let i = 0; i < dropped; i++) {
      const slot = this.dropSlots[i] ?? 0;
      heap.remove(slot);
      const record = this.table.bySlot[slot];
      if (record?.state === QUEUED) record.state = UNLOADED;
    }
    // Memory reuse off (F282): a tile no frame uses leaves the GPU and RAM at once; one still drawn (a fallback
    // ancestor, a fade) is kept by the residency until it is not.
    if ((this.flags & LOAD_KEEP_IN_MEMORY) === 0)
      for (const record of this.table.bySlot) {
        if (record.state !== READY || record.wantedFrame === this.frame || record.pinned) continue;
        const handle = this.options.handleBase + record.slot;
        this.evictKey[0] = handle;
        if (this.options.memory.residency.evictAt(this.evictKey, 0)) this.options.memory.ram.delete(handle);
      }
    let cancelling = false;
    for (let i = this.active.length - 1; i >= 0; i--) {
      const record = this.active[i];
      if (!record || record.wantedFrame === this.frame) continue;
      if (this.frame - record.wantedFrame < UNWANTED_FRAMES) {
        cancelling = true;
        continue;
      }
      this.cancel(record);
      // Cancelling may already have removed it (a worker pool reports the cancel at once): remove it, not index i.
      this.leaveActive(record);
    }
    // A request no longer wanted is cancelled by a later frame: ask for it, even when nothing else would draw (KB-105).
    if (cancelling) this.options.requestFrame();
  }

  private cancel(record: TileRecord): void {
    if (record.state === LOADING) this.observe(record, 'request', 'cancel');
    if (record.state === LOADING && record.consumer !== NO_SLOT) this.options.network.release(record.consumer);
    if (record.state === DECODING && record.task >= 0) this.options.workers.cancel(record.task);
    if (record.state === DECODED) {
      const tile = this.uploads.remove(record.slot);
      if (tile) closeImage(tile);
    }
    record.consumer = NO_SLOT;
    record.task = -1;
    if (record.state !== READY) record.state = UNLOADED;
  }

  /**
   * For a source whose missing tiles have nothing deeper: 1 when an ancestor is missing, so the tile is too, -1 while
   * an ancestor's answer is awaited, 0 otherwise (KB-352).
   */
  private above(coord: TileCoord): number {
    let x = coord.x;
    let y = coord.y;
    for (let level = coord.level - 1; level >= this.options.source.minLevel; level--) {
      x = Math.floor(x / 2);
      y = Math.floor(y / 2);
      const record = this.table.find(level, x, y);
      if (record?.missing) return 1;
      if (record?.state === QUEUED || record?.state === LOADING) return -1;
    }
    return 0;
  }

  /**
   * Starts the best queued request: 1 when started, 0 when it must wait (no free slot, or the pinned base is still
   * loading and the tile is not part of it), -1 when the tile had no data or its availability is not known yet.
   */
  private dispatchOne(): number {
    if (this.destroyed) return 0;
    // A tile whose host is full steps aside for the next ones, so a busy host never holds back the others (ADR 0007:
    // one queue, limits per host); the skipped tiles go back to the queue with their keys.
    let skipped = 0;
    let result = 0;
    for (;;) {
      const slot = this.heap.peek();
      const record = slot >= 0 ? this.table.bySlot[slot] : undefined;
      if (!record || (!record.pinned && !this.pinnedComplete)) break;
      const above = this.options.source.emptyBelowMissing === true ? this.above(record.coord) : 0;
      if (above < 0) {
        // An ancestor's answer is on its way: asked again when wanted again, once it is known whether anything is here.
        this.heap.pop();
        record.state = UNLOADED;
        result = -1;
        break;
      }
      const request =
        above > 0 ? 'noData' : this.options.source.request(record.coord, { url: '', hostIndex: 0 }, this.pixelRatio);
      if (request === 'noData') {
        this.heap.pop();
        record.state = NO_DATA;
        record.missing = above > 0;
        record.availabilityUnknown = false;
        this.settlePinned(record);
        result = -1;
        break;
      }
      if (request === 'unknown') {
        // Not known yet (availability that comes with an ancestor's metadata, F128): asked again when wanted again.
        this.heap.pop();
        record.state = UNLOADED;
        record.availabilityUnknown = true;
        result = -1;
        break;
      }
      record.availabilityUnknown = false;
      if (record.retries === 0) record.roundSuccesses = this.networkSuccesses;
      // Keyed by URL: another layer or engine instance on the page wanting the same tile shares the request (F095).
      const consumer = this.options.network.request(
        request.url,
        this.hostOf(request),
        this.options.source.transport,
        (outcome) => this.received(record, outcome),
        this.options.source.timeoutsMs,
        this.rateIndex,
      );
      this.heap.pop();
      if (consumer === NO_SLOT) {
        if (skipped === MAX_HOST_SKIPS) {
          this.heap.pushAt(slot, this.table.priorities, slot);
          break;
        }
        this.skippedSlots[skipped++] = slot;
        continue;
      }
      this.started(record, consumer);
      result = 1;
      break;
    }
    for (let i = 0; i < skipped; i++) {
      const slot = this.skippedSlots[i] ?? 0;
      this.heap.pushAt(slot, this.table.priorities, slot);
    }
    return result;
  }

  /** A request of a tile started under `consumer`. */
  private started(record: TileRecord, consumer: number): void {
    this.requested++;
    this.observe(record, 'request', 'start');
    // A synchronous transport may already have answered.
    if (record.state === QUEUED) {
      record.state = LOADING;
      record.consumer = consumer;
      this.active.push(record);
    }
  }

  /** The request with the page-wide index of its host, registered on first use. */
  private hostOf(request: TileRequest): TileRequest {
    const origin = /^[a-z][a-z0-9+.-]*:\/\/[^/]+/i.exec(request.url)?.[0] ?? '';
    let hostIndex = this.hosts.get(origin);
    if (hostIndex === undefined) {
      hostIndex = this.options.network.registerHost(origin, this.hostOptions);
      this.hosts.set(origin, hostIndex);
    }
    return { url: request.url, hostIndex };
  }

  private received(record: TileRecord, result: TransportResult): void {
    if (this.destroyed) return;
    record.consumer = NO_SLOT;
    this.observe(record, 'request', result.kind === 'ok' ? 'end' : result.kind === 'aborted' ? 'cancel' : 'fail');
    // An empty body is no data (`classifyTransportResult`), decided below like a 404.
    if (result.kind === 'ok' && result.bytes.byteLength > 0) {
      if (result.cached !== true) this.succeeded();
      if (this.outageDead > 0 && result.cached !== true) this.reviveOutageDead();
      record.attribution = result.attribution;
      record.freshUntilMs =
        result.maxAgeMs !== undefined && this.options.source.profile?.respectCacheHeaders === true
          ? this.options.now() + result.maxAgeMs
          : Infinity;
      // The RAM tier keeps a copy: the bytes themselves move to the worker.
      this.options.memory.ram.put(this.options.handleBase + record.slot, {
        bytes: result.bytes.slice(0),
        contentType: result.contentType,
      });
      this.decode(record, result.bytes, result.contentType);
      return;
    }
    this.leaveActive(record);
    const decision = decideAfterResult(result, record.retries, this.options.now(), this.options.random, this.decision);
    if (decision.failureClass === FAILURE_ABORTED) {
      record.state = UNLOADED;
    } else if (decision.failureClass === FAILURE_NO_DATA) {
      record.state = NO_DATA;
      record.missing = true;
    } else if (decision.retry) {
      if (decision.failureClass === FAILURE_TRANSIENT) this.failedTransiently();
      record.state = FAILED;
      record.retries++;
      this.table.eligibleAt[record.slot] = decision.nextEligibleMs;
      // Wake a frame when the retry becomes eligible: nothing else would.
      this.options.setTimer(() => this.options.requestFrame(), decision.nextEligibleMs - this.options.now());
    } else {
      const probing = record.retries === PROBING;
      record.state = DEAD;
      // Out of retries on transient failures: maybe an outage, so a fresh round once the source is back (ADR 0046).
      // When the source answered other tiles during the round, no outage hid the tile: it waits for the source to be
      // stable instead, so a success that merely arrives after it is not taken for the end of an outage (KB-204).
      if (decision.failureClass === FAILURE_TRANSIENT) {
        this.failedTransiently();
        if (!probing && this.networkSuccesses !== record.roundSuccesses) record.roundSuccesses = NEEDS_STABLE;
        this.awaitSource(record);
      }
      // A failed health check is not reported again.
      if (!probing)
        this.reportError(record, result.kind === 'network-error' && result.cause === 'cors' ? 'cors' : 'failed');
    }
    this.settlePinned(record);
    this.options.requestFrame();
  }

  /** A dead tile with rounds left waits for its source to answer again; the first one starts the health checks. */
  private awaitSource(record: TileRecord): void {
    if (record.rounds >= MAX_ROUNDS) {
      record.retries = OUT_OF_ROUNDS;
      return;
    }
    record.retries = AWAITING_SOURCE;
    this.outageDead++;
    // A failed health check leaves the checks running, their wait doubling.
    if (this.probeArmed) return;
    this.probeMs = PROBE_MS;
    this.armProbe(++this.probeToken);
  }

  /** The next health check: the waiting tile wanted most recently gets its round, and its answer tells for the rest. */
  private armProbe(token: number): void {
    this.probeArmed = true;
    this.options.setTimer(() => {
      if (this.destroyed || token !== this.probeToken) return;
      if (this.outageDead === 0) {
        this.probeArmed = false;
        return;
      }
      let probe: TileRecord | undefined;
      for (const record of this.table.bySlot)
        if (
          record.state === DEAD &&
          record.retries === AWAITING_SOURCE &&
          (!probe || record.wantedFrame > probe.wantedFrame)
        )
          probe = record;
      if (probe) {
        this.outageDead--;
        probe.state = UNLOADED;
        // One request: no retry, and a failure leaves the tile waiting with its rounds (ADR 0046).
        probe.retries = PROBING;
        this.options.requestFrame();
      }
      this.probeMs = Math.min(2 * this.probeMs, PROBE_MAX_MS);
      this.armProbe(token);
    }, this.probeMs);
  }

  /** The source answered again: its waiting tiles get a fresh round (ADR 0046). */
  private reviveOutageDead(): void {
    let waiting = 0;
    for (const record of this.table.bySlot)
      if (record.state === DEAD && record.retries === AWAITING_SOURCE) {
        if (record.roundSuccesses === NEEDS_STABLE) waiting++;
        else this.revive(record);
      }
    // Tiles that wait for stability keep the health checks running (KB-204).
    this.outageDead = waiting;
    if (waiting === 0) {
      this.probeToken++;
      this.probeArmed = false;
    }
    this.options.requestFrame();
  }

  /** A transient network failure: the source is not stable. */
  private failedTransiently(): void {
    this.successStreak = 0;
    this.lastFailureMs = this.options.now();
    this.roundsRestored = false;
  }

  /** A network success: once the source is stable again, every tile gets its rounds back (ADR 0046). */
  private succeeded(): void {
    this.networkSuccesses++;
    this.successStreak++;
    if (this.roundsRestored) return;
    if (this.successStreak < STABLE_SUCCESSES && this.options.now() - this.lastFailureMs < STABLE_MS) return;
    this.roundsRestored = true;
    for (const record of this.table.bySlot) {
      record.rounds = 0;
      if (record.state !== DEAD) continue;
      if (record.retries === OUT_OF_ROUNDS) this.revive(record);
      else if (record.retries === AWAITING_SOURCE && record.roundSuccesses === NEEDS_STABLE) {
        this.outageDead--;
        this.revive(record);
      }
    }
    this.options.requestFrame();
  }

  private revive(record: TileRecord): void {
    record.state = UNLOADED;
    record.retries = 0;
    record.rounds++;
  }

  /** Backs a tile off after a decode that failed for a reason other than its bytes, or reports it for good. */
  private retryLater(record: TileRecord): void {
    if (++record.retries > MAX_DECODE_RETRIES) {
      record.state = DEAD;
      this.reportError(record, 'failed');
      return;
    }
    this.failFor(record, DECODE_RETRY_MS * 2 ** (record.retries - 1));
  }

  /** Fails `record` until `delayMs` from now, and wakes a frame then: nothing else would. */
  private failFor(record: TileRecord, delayMs: number): void {
    record.state = FAILED;
    this.table.eligibleAt[record.slot] = this.options.now() + delayMs;
    this.options.setTimer(() => this.options.requestFrame(), delayMs);
  }

  private reportError(record: TileRecord, reason: TileErrorReason): void {
    this.observe(record, 'tile', 'failed');
    const { level, x, y } = record.coord;
    this.options.tileError(this.options.source, level, x, y, reason);
  }

  private decode(record: TileRecord, bytes: ArrayBuffer, contentType: string): void {
    record.state = DECODING;
    const request = this.options.decodeTask(bytes, contentType, record.coord);
    const run = request.run;
    if (run) {
      // Between frames, in a timer of its own, like a worker's reply.
      record.task = -1;
      this.options.setTimer(() => this.decoded(record, runInline(run)), 0);
      return;
    }
    record.task = this.options.workers.run(
      {
        task: request.task,
        input: request.input,
        transfer: [bytes],
        priority: this.table.priorities[record.slot] ?? 0,
      },
      (outcome) => this.decoded(record, outcome),
    );
  }

  private decoded(record: TileRecord, outcome: WorkerTaskOutcome): void {
    record.task = -1;
    if (this.destroyed || record.state !== DECODING) {
      if (outcome.ok) closeImage(outcome.output as DecodedTile);
      return;
    }
    if (!outcome.ok) {
      this.leaveActive(record);
      const code = outcome.error.code;
      if (code === 'cancelled' || code === 'aborted') {
        record.state = UNLOADED;
      } else if (
        code === 'task-failed' &&
        (outcome.error.taskCode === 'unsupported' || outcome.error.taskCode === 'no-data')
      ) {
        // `no-data`: a tile the source fills with its blank color (F618).
        record.state = NO_DATA;
      } else if (code === 'task-failed' && outcome.error.taskCode === 'format-unsupported') {
        // Valid data the engine or device cannot use: reported once, never retried (ADR 0020 rule 4).
        record.state = DEAD;
        this.options.memory.ram.delete(this.options.handleBase + record.slot);
        this.reportError(record, 'unsupported');
      } else if (code === 'task-failed') {
        // Bytes of a declared format that do not decode: quarantined and reported, then requested again once the
        // source answers, at most MAX_ROUNDS times: the bytes may have been damaged in transit (ADR 0046).
        const probing = record.retries === PROBING;
        record.state = DEAD;
        this.options.memory.ram.delete(this.options.handleBase + record.slot);
        if (!probing) this.reportError(record, 'corrupt');
        // Not a sign of an unstable source: a really corrupt tile then gets its rounds back only after network faults.
        this.awaitSource(record);
      } else {
        // The worker crashed, timed out or is unavailable: retried with backoff from the RAM copy, at most
        // MAX_DECODE_RETRIES times, then reported (F091).
        this.retryLater(record);
      }
      this.settlePinned(record);
      this.options.requestFrame();
      return;
    }
    const tile = outcome.output as PendingUpload;
    this.options.onDecoded?.(record.coord, tile);
    tile.slot = record.slot;
    record.state = DECODED;
    // The pinned base uploads first (class 0 keys are the lowest). Block-compressed tiles (KTX2) have their own cost.
    const compressed = (tile.image as { kind?: unknown } | null)?.kind === 'compressed';
    this.uploads.enqueue(record.slot, this.table.priorities[record.slot] ?? 0, tile, compressed);
    this.options.requestFrame();
  }

  private upload(tile: PendingUpload, measuredMs: Float64Array): void {
    const record = this.table.bySlot[tile.slot];
    if (!record) return;
    const handle = this.options.handleBase + record.slot;
    const residency = this.options.memory.residency;
    this.leaveActive(record);
    // Over the GPU budget with nothing evictable: refused and counted; the bytes stay in RAM for a later frame.
    if (!residency.admit(handle, tile.gpuBytes)) {
      // Not uploaded: not counted. The bytes stay in RAM; the tile waits before it is tried again, and meanwhile its
      // ancestors are drawn and requested.
      closeImage(tile);
      this.failFor(record, REFUSED_RETRY_MS);
      measuredMs[0] = UPLOAD_REFUSED;
      return;
    }
    const startMs = this.options.now();
    this.options.uploadTexture(handle, tile);
    measuredMs[0] = this.options.now() - startMs;
    residency.touch(handle, this.options.memory.frame());
    if (record.pinned) residency.setPinned(handle, true);
    record.state = READY;
    record.retries = 0;
    this.observe(record, 'tile', 'ready');
    this.settlePinned(record);
  }

  /** Counts a pinned tile once it is resident or known to have no data. */
  private settlePinned(record: TileRecord): void {
    if (
      !record.pinned ||
      record.settled ||
      (record.state !== READY && record.state !== NO_DATA && record.state !== DEAD)
    )
      return;
    record.settled = true;
    this.pinnedSettled++;
  }

  /** Traces an event and logs requests at the debug level; builds nothing while both are off. */
  private observe(record: TileRecord, kind: 'tile' | 'request', event: string): void {
    const observability = this.options.observability;
    if (!observability) return;
    const tracing = observability.tracer.enabled;
    const logging = kind === 'request' && event === 'start' && observability.logger.enabled('debug');
    if (!tracing && !logging) return;
    const subject = `${record.coord.level}/${record.coord.x}/${record.coord.y}`;
    if (tracing) observability.tracer.record(kind, event, subject);
    // The priority names the path that wanted the tile: visible, preload, prefetch (KB-174).
    const priority = this.table.priorities[record.slot] ?? 0;
    if (logging)
      observability.logger.log('debug', `${this.options.source.id}: request ${subject} at priority ${priority}`);
  }

  private leaveActive(record: TileRecord): void {
    const at = this.active.indexOf(record);
    if (at >= 0) this.active.splice(at, 1);
  }
}

function closeImage(tile: DecodedTile): void {
  (tile.image as { close?: () => void }).close?.();
}
