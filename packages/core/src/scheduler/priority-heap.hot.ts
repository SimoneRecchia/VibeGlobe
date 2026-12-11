// SPDX-License-Identifier: PolyForm-Noncommercial-1.0.0. Copyright Simone Recchia. Free for noncommercial use;
// commercial use needs a license from the owner: https://github.com/SimoneRecchia/VibeGlobe/blob/main/COMMERCIAL.md
/**
 * @hotpath Updated and drained every frame over every queued tile request (ADR 0007: want, drop, dispatch); a
 * priority passed as a call argument would be boxed in code V8 did not inline, so priorities are read from typed arrays
 * (ADR 0018).
 * @benchmark benchmarks/run.ts
 */
import { grownArray } from '../collections/typed-arrays.js';

const MIN_CAPACITY = 16;
const ABSENT = -1;

/**
 * A binary min-heap of record indices (non-negative integers) ordered by priority, lower first; equal priorities pop
 * in ascending record index, so the order is deterministic. A NaN priority counts as +Infinity.
 *
 * Priorities are passed as `priorities[at]`, an element of a typed array the caller already holds (the tile table's
 * priority column), so no double crosses a call boundary. Every operation allocates nothing once the heap has grown to
 * the working set: the heap and the index-to-position table grow by doubling on a separate slow path.
 */
export class PriorityHeap {
  /** Record index at each heap position. */
  private items: Int32Array;
  /** Priority at each heap position, kept beside `items` for locality. */
  private keys: Float64Array;
  /** Heap position of each record index, or -1 when the record is not in the heap. */
  private positions: Int32Array;
  private count = 0;

  /**
   * @param initialCapacity - Expected number of queued records.
   * @param initialRecordCapacity - Expected largest record index plus one.
   */
  constructor(initialCapacity = MIN_CAPACITY, initialRecordCapacity = MIN_CAPACITY) {
    const capacity = initialCapacity > MIN_CAPACITY ? initialCapacity : MIN_CAPACITY;
    const records = initialRecordCapacity > MIN_CAPACITY ? initialRecordCapacity : MIN_CAPACITY;
    this.items = new Int32Array(capacity);
    this.keys = new Float64Array(capacity);
    this.positions = new Int32Array(records).fill(ABSENT);
  }

  /** Number of records in the heap. */
  get size(): number {
    return this.count;
  }

  /** The record at heap position `position`, from 0 to `size − 1`: every record, in no particular order. */
  at(position: number): number {
    return this.items[position] ?? ABSENT;
  }

  /** True when the record index is in the heap. */
  has(index: number): boolean {
    return index >= 0 && index < this.positions.length && this.positions[index] !== ABSENT;
  }

  /** The record index with the lowest priority, without removing it, or -1 when empty. */
  peek(): number {
    return this.count === 0 ? ABSENT : (this.items[0] ?? ABSENT);
  }

  /**
   * Inserts record `index` with priority `priorities[at]`, or changes its priority when it is already in the heap.
   * `index` must be a non-negative integer.
   */
  pushAt(index: number, priorities: ArrayLike<number>, at: number): void {
    if (this.has(index)) {
      this.updateAt(index, priorities, at);
      return;
    }
    const position = this.place(index, priorities, at);
    this.siftUp(position);
  }

  /** Removes and returns the record index with the lowest priority, or -1 when empty. */
  pop(): number {
    if (this.count === 0) return ABSENT;
    const top = this.items[0] ?? ABSENT;
    this.removeAtPosition(0);
    return top;
  }

  /** Removes record `index`; returns false when it was not in the heap. */
  remove(index: number): boolean {
    if (!this.has(index)) return false;
    this.removeAtPosition(this.positions[index] ?? 0);
    return true;
  }

  /** Sets the priority of record `index` to `priorities[at]`; returns false (and does nothing) when it is absent. */
  updateAt(index: number, priorities: ArrayLike<number>, at: number): boolean {
    if (!this.has(index)) return false;
    const position = this.positions[index] ?? 0;
    const previous = this.keys[position] ?? 0;
    const given = priorities[at] ?? Infinity;
    const next = given === given ? given : Infinity;
    this.keys[position] = next;
    if (next < previous) this.siftUp(position);
    else if (next > previous) this.siftDown(position);
    return true;
  }

  /** Writes the record at the end of the heap and returns its position, growing the storage first if needed. */
  private place(index: number, priorities: ArrayLike<number>, at: number): number {
    if (index >= this.positions.length) this.growRecords(index);
    if (this.count === this.items.length) this.growHeap();
    const position = this.count++;
    this.items[position] = index;
    const priority = priorities[at] ?? Infinity;
    // NaN would break every comparison; it sorts last instead (`x === x` is false only for NaN, without a call).
    this.keys[position] = priority === priority ? priority : Infinity;
    this.positions[index] = position;
    return position;
  }

  private removeAtPosition(position: number): void {
    const removed = this.items[position] ?? 0;
    this.positions[removed] = ABSENT;
    const last = --this.count;
    if (position === last) return;
    const moved = this.items[last] ?? 0;
    const movedKey = this.keys[last] ?? 0;
    this.items[position] = moved;
    this.keys[position] = movedKey;
    this.positions[moved] = position;
    // The moved record came from a leaf: it may belong above or below the hole.
    if (position > 0 && this.before(position, (position - 1) >> 1)) this.siftUp(position);
    else this.siftDown(position);
  }

  /** True when the record at position `a` pops before the record at position `b`. */
  private before(a: number, b: number): boolean {
    const keyA = this.keys[a] ?? 0;
    const keyB = this.keys[b] ?? 0;
    if (keyA < keyB) return true;
    if (keyA > keyB) return false;
    return (this.items[a] ?? 0) < (this.items[b] ?? 0);
  }

  private siftUp(start: number): void {
    let position = start;
    while (position > 0) {
      const parent = (position - 1) >> 1;
      if (!this.before(position, parent)) return;
      this.swap(position, parent);
      position = parent;
    }
  }

  private siftDown(start: number): void {
    let position = start;
    for (;;) {
      const left = position * 2 + 1;
      if (left >= this.count) return;
      const right = left + 1;
      const child = right < this.count && this.before(right, left) ? right : left;
      if (!this.before(child, position)) return;
      this.swap(position, child);
      position = child;
    }
  }

  private swap(a: number, b: number): void {
    const itemA = this.items[a] ?? 0;
    const itemB = this.items[b] ?? 0;
    const keyA = this.keys[a] ?? 0;
    this.items[a] = itemB;
    this.items[b] = itemA;
    this.keys[a] = this.keys[b] ?? 0;
    this.keys[b] = keyA;
    this.positions[itemB] = a;
    this.positions[itemA] = b;
  }

  /** Slow path: doubles the heap storage. */
  private growHeap(): void {
    this.items = grownArray(this.items, this.items.length * 2);
    this.keys = grownArray(this.keys, this.keys.length * 2);
  }

  /** Slow path: grows the index-to-position table until it holds `index`. */
  private growRecords(index: number): void {
    let length = this.positions.length * 2;
    while (length <= index) length *= 2;
    const positions = new Int32Array(length).fill(ABSENT);
    positions.set(this.positions);
    this.positions = positions;
  }
}
