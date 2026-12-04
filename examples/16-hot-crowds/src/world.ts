// The crowd's world: one WebAssembly.Memory holding every array, laid out above the hot module's
// heapBase, so the plain JS and the compiled Wasm read and write the same bytes. Handles
// ({ byteOffset, length }) cross threads; each thread makes its own typed-array views from them.
import type * as Crowd from "./crowd.hot.ts";

/** The hot module's API: crowd.hot.ts itself (plain JS) or ptsc's shim (Wasm). Same functions. */
export type Hot = Pick<typeof Crowd, "genMap" | "flipGates" | "flowField" | "bin" | "initAgents" | "stepAgents" | "hashAgents" | "EXITS" | "REFLOW">;

export interface Size {
  W: number;
  H: number;
  agents: number;
  seed: number;
  /** Threads that will step it (each gets its own BFS scratch). */
  threads: number;
}
type Kind = "u8" | "i32";
interface Handle {
  byteOffset: number;
  length: number;
  kind: Kind;
}
export interface Layout {
  size: Size;
  heapBase: number;
  bytes: number;
  /** Control words for the thread team (Int32Array, 16 entries). */
  ctl: Handle;
  map: Handle;
  dir: Handle;
  start: Handle;
  slots: Handle;
  count: Handle;
  goal: Handle;
  /** Positions in grid order and each agent's slot (bin). */
  bx: Handle;
  by: Handle;
  slotOf: Handle;
  /** Positions and velocities, two sets (A: even steps read, B: odd steps read). */
  px: [Handle, Handle];
  py: [Handle, Handle];
  vx: [Handle, Handle];
  vy: [Handle, Handle];
  /** Per-thread BFS scratch. */
  dist: Handle[];
  queue: Handle[];
}

export function layout(size: Size, heapBase: number, exits = 4): Layout {
  let at = (heapBase + 15) & ~15;
  const take = (kind: Kind, length: number): Handle => {
    const h = { byteOffset: at, length, kind };
    at += ((kind === "u8" ? length : length * 4) + 15) & ~15;
    return h;
  };
  const WH = size.W * size.H, n = size.agents;
  const two = (k: Kind) => [take(k, n), take(k, n)] as [Handle, Handle];
  const L: Layout = {
    size,
    heapBase,
    bytes: 0,
    ctl: take("i32", 16),
    map: take("u8", WH),
    dir: take("u8", WH * exits),
    start: take("i32", WH + 1),
    slots: take("i32", n),
    count: take("i32", WH),
    goal: take("u8", n),
    bx: take("i32", n),
    by: take("i32", n),
    slotOf: take("i32", n),
    px: two("i32"),
    py: two("i32"),
    vx: two("i32"),
    vy: two("i32"),
    dist: [],
    queue: [],
  };
  for (let t = 0; t < size.threads; t++) {
    L.dist.push(take("i32", WH));
    L.queue.push(take("i32", WH));
  }
  L.bytes = at;
  return L;
}

/** A Memory big enough for the layout: shared when this context can share it (threads). */
export function memoryFor(L: Layout, shared: boolean): WebAssembly.Memory {
  const pages = Math.ceil(L.bytes / 65536) + 1;
  return new WebAssembly.Memory({ initial: pages, maximum: pages, shared });
}

/** This thread's views of the layout. */
export function views(L: Layout, memory: WebAssembly.Memory) {
  const b = memory.buffer;
  const v = (h: Handle) => (h.kind === "u8" ? new Uint8Array(b, h.byteOffset, h.length) : new Int32Array(b, h.byteOffset, h.length));
  const u8 = (h: Handle) => v(h) as Uint8Array;
  const i32 = (h: Handle) => v(h) as Int32Array;
  return {
    ctl: i32(L.ctl),
    map: u8(L.map),
    dir: u8(L.dir),
    start: i32(L.start),
    slots: i32(L.slots),
    count: i32(L.count),
    goal: u8(L.goal),
    bx: i32(L.bx),
    by: i32(L.by),
    slotOf: i32(L.slotOf),
    px: L.px.map(i32),
    py: L.py.map(i32),
    vx: L.vx.map(i32),
    vy: L.vy.map(i32),
    dist: L.dist.map(i32),
    queue: L.queue.map(i32),
  };
}
export type Views = ReturnType<typeof views>;

/** The map and the agents at step 0 (one thread, before the team starts). */
export function init(hot: Hot, L: Layout, V: Views): void {
  const { W, H, agents, seed } = L.size;
  hot.genMap(V.map, W, H, seed >>> 0);
  hot.initAgents(V.map, W, H, agents, V.px[0], V.py[0], V.vx[0], V.vy[0], V.goal);
}

/** Thread `index` of `threads`: its share of the work for step `step`'s phase. */
export function flowShare(hot: Hot, L: Layout, V: Views, index: number, threads: number): void {
  const { W, H } = L.size;
  for (let e = index; e < hot.EXITS; e += threads) hot.flowField(V.map, W, H, e, V.dist[index], V.queue[index], V.dir, e * W * H);
}
export function stepShare(hot: Hot, L: Layout, V: Views, step: number, index: number, threads: number): void {
  const { W, H, agents } = L.size;
  const lo = Math.floor((agents * index) / threads), hi = Math.floor((agents * (index + 1)) / threads);
  const a = step & 1, b = a ^ 1;
  hot.stepAgents(lo, hi, step, V.map, W, H, V.dir, V.start, V.slots, V.bx, V.by, V.slotOf, V.px[a], V.py[a], V.vx[a], V.vy[a], V.px[b], V.py[b], V.vx[b], V.vy[b], V.goal);
}
/** Before step `step`: the gates and flow fields when due (flipGates on one thread), then the grid. */
export function binFor(hot: Hot, L: Layout, V: Views, step: number): void {
  const { W, H, agents } = L.size, a = step & 1;
  hot.bin(V.px[a], V.py[a], agents, W, H, V.start, V.slots, V.count, V.bx, V.by, V.slotOf);
}
export function hashAt(hot: Hot, L: Layout, V: Views, step: number): number {
  const a = step & 1;
  return hot.hashAgents(V.px[a], V.py[a], V.vx[a], V.vy[a], V.goal, L.size.agents) >>> 0;
}
