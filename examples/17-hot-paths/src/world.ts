// The paths' world: one WebAssembly.Memory holding every array, laid out above the hot module's
// heapBase, so the plain JS and the compiled Wasm read and write the same bytes. Handles
// ({ byteOffset, length }) cross threads; each thread makes its own typed-array views from them.
import type * as Paths from "./paths.hot.ts";

/** The hot module's API: paths.hot.ts itself (plain JS) or ptsc's shim (Wasm). Same functions. */
export type Hot = Pick<typeof Paths, "genGrid" | "flipDoors" | "genQueries" | "answer" | "hashAnswers" | "ANSWER">;

export interface Size {
  W: number;
  H: number;
  /** Path queries a frame. */
  queries: number;
  seed: number;
  /** Threads that answer them (each gets its own search scratch). */
  threads: number;
}
/** The doors open and shut every DOORS frames. */
export const DOORS = 30;
/** Control words: the running hash of every frame's answers. */
export const HASH = 5;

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
  /** Heap entries per thread. */
  cap: number;
  /** Control words for the thread team (Int32Array, 16 entries). */
  ctl: Handle;
  grid: Handle;
  /** The frame's queries (from, to) and answers (4 words each). */
  qs: Handle;
  out: Handle;
  /** Per-thread search scratch. */
  g: Handle[];
  stamp: Handle[];
  from: Handle[];
  hk: Handle[];
  hv: Handle[];
}

export function layout(size: Size, heapBase: number): Layout {
  let at = (heapBase + 15) & ~15;
  const take = (kind: Kind, length: number): Handle => {
    const h = { byteOffset: at, length, kind };
    at += ((kind === "u8" ? length : length * 4) + 15) & ~15;
    return h;
  };
  const WH = size.W * size.H, cap = 2 * WH;
  const L: Layout = {
    size,
    heapBase,
    bytes: 0,
    cap,
    ctl: take("i32", 16),
    grid: take("u8", WH),
    qs: take("i32", size.queries * 2),
    out: take("i32", size.queries * 4),
    g: [],
    stamp: [],
    from: [],
    hk: [],
    hv: [],
  };
  for (let t = 0; t < size.threads; t++) {
    L.g.push(take("i32", WH));
    L.stamp.push(take("i32", WH));
    L.from.push(take("u8", WH));
    L.hk.push(take("i32", cap));
    L.hv.push(take("i32", cap));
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
  const u8 = (h: Handle) => new Uint8Array(b, h.byteOffset, h.length);
  const i32 = (h: Handle) => new Int32Array(b, h.byteOffset, h.length);
  return {
    ctl: i32(L.ctl),
    grid: u8(L.grid),
    qs: i32(L.qs),
    out: i32(L.out),
    g: L.g.map(i32),
    stamp: L.stamp.map(i32),
    from: L.from.map(u8),
    hk: L.hk.map(i32),
    hv: L.hv.map(i32),
  };
}
export type Views = ReturnType<typeof views>;

/** The grid at frame 0 (one thread, before the team starts). */
export function init(hot: Hot, L: Layout, V: Views): void {
  const { W, H, seed } = L.size;
  hot.genGrid(V.grid, W, H, seed >>> 0);
  V.ctl[HASH] = 0;
}

/** Before frame `frame` (the leader alone): the doors when due, then the frame's queries. */
export function prepare(hot: Hot, L: Layout, V: Views, frame: number): void {
  const { W, H, seed, queries } = L.size;
  if (frame > 0 && frame % DOORS === 0) hot.flipDoors(V.grid, W, H, seed >>> 0, frame / DOORS);
  hot.genQueries(V.grid, W, H, seed >>> 0, frame, queries, V.qs);
}
/** Thread `index` of `threads`: its range of the frame's queries. */
export function answerShare(hot: Hot, L: Layout, V: Views, frame: number, index: number, threads: number): void {
  const { W, H, queries } = L.size;
  const lo = Math.floor((queries * index) / threads), hi = Math.floor((queries * (index + 1)) / threads);
  // gen0 + q is unique per search on this thread across frames (stamp starts at 0: gen 0 is never used).
  hot.answer(lo, hi, V.grid, W, H, V.qs, V.out, V.g[index], V.stamp[index], V.from[index], V.hk[index], V.hv[index], L.cap, frame * queries + 1);
}
/** After frame `frame` (the leader alone): fold its answers into the running hash. */
export function finish(hot: Hot, L: Layout, V: Views): void {
  V.ctl[HASH] = hot.hashAnswers(V.out, L.size.queries, V.ctl[HASH] >>> 0) | 0;
}
export function hashAt(_hot: Hot, _L: Layout, V: Views): number {
  return V.ctl[HASH] >>> 0;
}
