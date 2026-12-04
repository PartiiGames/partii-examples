// @partii-hot
// Pathfinding in Partii Hot TS: many units asking for paths across one big weighted grid each frame
// (an RTS's "right-click to move"). The same file runs as plain JavaScript (the dev loop, Chrome's
// JIT) and compiles ahead of time to Wasm and native code (ptsc), with bit-identical results.
//
// The world: a W x H grid of tile costs (road 1, grass 2, mud 5; 0 is a wall) with wall segments and
// doors that open and close every few frames. Each frame answers Q queries (from, to) with A*:
// 8 directions, no corner cutting, integer costs (10 straight, 14 diagonal, times the tile's cost),
// the octile heuristic, a binary heap in typed arrays, and a closed set stamped per query so nothing
// is cleared between searches. All integer maths, so every engine agrees.
//
// Threads: each thread answers a range of the frame's queries with its own scratch (g, stamp, from,
// heap); they all read the one grid and write their own answers.

/** Tile costs in the grid (0 = wall). */
export const WALL: i32 = 0;
export const ROAD: i32 = 1;
export const GRASS: i32 = 2;
export const MUD: i32 = 5;
/** A door's tile while it is shut (it opens back to ROAD). */
export const DOOR_SHUT: i32 = 128;
/** Words per answer in `out`: cost, path length, path hash, tiles expanded. */
export const ANSWER: i32 = 4;
/** No path (cost), or the heap ran out (cost). */
export const NO_PATH: i32 = -1;
export const HEAP_FULL: i32 = -2;

// Directions 0-7: E, NE, N, NW, W, SW, S, SE.
const DX: Int32Array = new Int32Array([1, 1, 0, -1, -1, -1, 0, 1]);
const DY: Int32Array = new Int32Array([0, -1, -1, -1, 0, 1, 1, 1]);
const STEP: Int32Array = new Int32Array([10, 14, 10, 14, 10, 14, 10, 14]);

/** A 32-bit hash (integer only; the same in JS, Wasm and C). */
export function mix(a: u32, b: u32): u32 {
  let h: u32 = Math.imul(a ^ 0x9e3779b9, 0x85ebca6b) >>> 0;
  h = (h ^ (h >>> 13) ^ b) >>> 0;
  h = Math.imul(h, 0xc2b2ae35) >>> 0;
  return (h ^ (h >>> 16)) >>> 0;
}

/**
 * The grid: terrain from `seed` in 8 x 8 patches (mostly grass, roads, mud), a border wall, and wall
 * segments with a door every so often. Doors start open (ROAD). Fills `grid` (W * H tiles).
 */
export function genGrid(grid: Uint8Array, W: i32, H: i32, seed: u32): void {
  for (let y: i32 = 0; y < H; y++) {
    for (let x: i32 = 0; x < W; x++) {
      const r: u32 = mix(seed, ((y >> 3) * 65536 + (x >> 3)) >>> 0) & 15;
      let c: i32 = GRASS;
      if (r < 4) c = ROAD;
      else if (r > 12) c = MUD;
      if (x === 0 || y === 0 || x === W - 1 || y === H - 1) c = WALL;
      grid[y * W + x] = c;
    }
  }
  // Wall segments: one per 24 x 24 cell, horizontal or vertical, 6-20 tiles long, a door in the middle.
  for (let cy: i32 = 0; cy < ((H / 24) | 0); cy++) {
    for (let cx: i32 = 0; cx < ((W / 24) | 0); cx++) {
      const r: u32 = mix(seed ^ 0x5eed, (cy * 4096 + cx) >>> 0);
      const len: i32 = 6 + ((r >>> 4) % 15);
      const x0: i32 = cx * 24 + 2 + ((r >>> 12) & 7);
      const y0: i32 = cy * 24 + 2 + ((r >>> 16) & 7);
      const vertical: bool = (r & 1) === 1;
      for (let k: i32 = 0; k < len; k++) {
        const x: i32 = vertical ? x0 : x0 + k;
        const y: i32 = vertical ? y0 + k : y0;
        if (x > 0 && y > 0 && x < W - 1 && y < H - 1) grid[y * W + x] = k === len >> 1 ? ROAD : WALL;
      }
    }
  }
}

/** Every door (the middle tile of each segment) opens or shuts, by `seed` and the frame's `epoch`. */
export function flipDoors(grid: Uint8Array, W: i32, H: i32, seed: u32, epoch: i32): void {
  for (let cy: i32 = 0; cy < ((H / 24) | 0); cy++) {
    for (let cx: i32 = 0; cx < ((W / 24) | 0); cx++) {
      const r: u32 = mix(seed ^ 0x5eed, (cy * 4096 + cx) >>> 0);
      const len: i32 = 6 + ((r >>> 4) % 15);
      const x0: i32 = cx * 24 + 2 + ((r >>> 12) & 7);
      const y0: i32 = cy * 24 + 2 + ((r >>> 16) & 7);
      const vertical: bool = (r & 1) === 1;
      const half: i32 = len >> 1;
      const x: i32 = vertical ? x0 : x0 + half;
      const y: i32 = vertical ? y0 + half : y0;
      if (x > 0 && y > 0 && x < W - 1 && y < H - 1) {
        const shut: bool = (mix(r, epoch >>> 0) & 3) === 0;
        grid[y * W + x] = shut ? DOOR_SHUT : ROAD;
      }
    }
  }
}

/** A tile a unit can stand on (not a wall, not a shut door). */
function open(c: i32): bool {
  return c !== WALL && c !== DOOR_SHUT;
}

/** How far a query's goal may be from its start, in tiles on each axis (a unit's move order: a screen or two). */
export const REACH: i32 = 48;

/** A random open tile, from hash `r`, within REACH of (cx, cy) (the whole grid when cx < 0). */
function pick(grid: Uint8Array, W: i32, H: i32, r0: u32, cx: i32, cy: i32): i32 {
  let r: u32 = r0;
  for (;;) {
    let x: i32 = ((r & 0xffff) % (W >>> 0)) | 0;
    let y: i32 = ((r >>> 16) % (H >>> 0)) | 0;
    if (cx >= 0) {
      x = cx - REACH + (((r & 0xffff) % ((2 * REACH + 1) >>> 0)) | 0);
      y = cy - REACH + (((r >>> 16) % ((2 * REACH + 1) >>> 0)) | 0);
    }
    if (x > 0 && y > 0 && x < W - 1 && y < H - 1 && open(grid[y * W + x])) return y * W + x;
    r = mix(r, 7);
  }
}

/** The frame's Q queries (from, to as open tiles; to within REACH of from), by `seed` and `frame`. */
export function genQueries(grid: Uint8Array, W: i32, H: i32, seed: u32, frame: i32, Q: i32, qs: Int32Array): void {
  for (let q: i32 = 0; q < Q; q++) {
    const a: i32 = pick(grid, W, H, mix(seed ^ 0x9a7b5, ((frame * Q + q) * 2) >>> 0), -1, 0);
    const ay: i32 = (a / W) | 0;
    qs[q * 2] = a;
    qs[q * 2 + 1] = pick(grid, W, H, mix(seed ^ 0x9a7b5, ((frame * Q + q) * 2 + 1) >>> 0), a - ay * W, ay);
  }
}

/** The octile distance from (ax, ay) to (bx, by) in cost units (admissible: every tile costs at least 1). */
function octile(ax: i32, ay: i32, bx: i32, by: i32): i32 {
  let dx: i32 = ax - bx;
  let dy: i32 = ay - by;
  if (dx < 0) dx = -dx;
  if (dy < 0) dy = -dy;
  return dx > dy ? 10 * dx + 4 * dy : 10 * dy + 4 * dx;
}

/** The heap (keys and tiles, `n` entries) after pushing (k, v): sift up. Returns the new size. */
function heapPush(hk: Int32Array, hv: Int32Array, n: i32, k: i32, v: i32): i32 {
  let i: i32 = n;
  while (i > 0) {
    const p: i32 = (i - 1) >> 1;
    const pk: i32 = hk[p];
    if (pk < k || (pk === k && hv[p] <= v)) break;
    hk[i] = pk;
    hv[i] = hv[p];
    i = p;
  }
  hk[i] = k;
  hv[i] = v;
  return n + 1;
}

/** Removes the top of the heap (size n > 0): sift the last entry down. */
function heapPop(hk: Int32Array, hv: Int32Array, n: i32): void {
  const m: i32 = n - 1;
  const k: i32 = hk[m];
  const v: i32 = hv[m];
  let i: i32 = 0;
  for (;;) {
    let c: i32 = 2 * i + 1;
    if (c >= m) break;
    const r: i32 = c + 1;
    if (r < m && (hk[r] < hk[c] || (hk[r] === hk[c] && hv[r] < hv[c]))) c = r;
    if (hk[c] > k || (hk[c] === k && hv[c] >= v)) break;
    hk[i] = hk[c];
    hv[i] = hv[c];
    i = c;
  }
  hk[i] = k;
  hv[i] = v;
}

/**
 * A* from `src` to `dst`. Scratch (W * H each): g (cost so far), stamp (2 * gen: seen this search;
 * 2 * gen + 1: closed), from (the direction each tile was reached by); the heap holds `cap` entries.
 * Writes the answer at out[at .. at + 4]: cost (or NO_PATH / HEAP_FULL), path length in tiles,
 * a hash of the path's tiles, tiles expanded.
 */
export function aStar(grid: Uint8Array, W: i32, H: i32, src: i32, dst: i32, g: Int32Array, stamp: Int32Array, from: Uint8Array, hk: Int32Array, hv: Int32Array, cap: i32, gen: i32, out: Int32Array, at: i32): void {
  const seen: i32 = gen * 2;
  const closed: i32 = seen + 1;
  // Tiles are y * W + x; the search keeps coordinates alongside, so it never divides.
  const sy: i32 = (src / W) | 0;
  const dy0: i32 = (dst / W) | 0;
  const dx0: i32 = dst - dy0 * W;
  g[src] = 0;
  stamp[src] = seen;
  let n: i32 = heapPush(hk, hv, 0, octile(src - sy * W, sy, dx0, dy0), src);
  let expanded: i32 = 0;
  let cost: i32 = NO_PATH;
  while (n > 0) {
    const t: i32 = hv[0];
    heapPop(hk, hv, n);
    n = n - 1;
    if (stamp[t] === closed) continue;
    stamp[t] = closed;
    expanded++;
    if (t === dst) {
      cost = g[t];
      break;
    }
    const gt: i32 = g[t];
    const ty: i32 = (t / W) | 0; // one division a tile expanded (none a neighbour)
    const tx: i32 = t - ty * W;
    for (let d: i32 = 0; d < 8; d++) {
      const nx: i32 = tx + DX[d];
      const ny: i32 = ty + DY[d];
      if (nx < 0 || ny < 0 || nx >= W || ny >= H) continue;
      const u: i32 = ny * W + nx;
      const c: i32 = grid[u];
      if (!open(c)) continue;
      // No corner cutting: a diagonal needs both of its side tiles open.
      if ((d & 1) === 1 && (!open(grid[ty * W + nx]) || !open(grid[ny * W + tx]))) continue;
      const su: i32 = stamp[u];
      if (su === closed) continue;
      const gu: i32 = gt + STEP[d] * c;
      if (su === seen && g[u] <= gu) continue;
      if (n >= cap) {
        cost = HEAP_FULL;
        n = 0;
        break;
      }
      g[u] = gu;
      stamp[u] = seen;
      from[u] = d;
      n = heapPush(hk, hv, n, gu + octile(nx, ny, dx0, dy0), u);
    }
  }
  // Walk the path back from dst: its length and a hash of its tiles.
  let len: i32 = 0;
  let h: u32 = 0x811c9dc5;
  if (cost >= 0) {
    let t: i32 = dst;
    len = 1;
    h = mix(h, t >>> 0);
    while (t !== src) {
      const d: i32 = from[t];
      t = t - DY[d] * W - DX[d];
      h = mix(h, t >>> 0);
      len++;
    }
  }
  out[at] = cost;
  out[at + 1] = len;
  out[at + 2] = h | 0;
  out[at + 3] = expanded;
}

/** Queries lo..hi of the frame (qs: from, to pairs) with this thread's scratch; `gen0` is unique per search across frames. */
export function answer(lo: i32, hi: i32, grid: Uint8Array, W: i32, H: i32, qs: Int32Array, out: Int32Array, g: Int32Array, stamp: Int32Array, from: Uint8Array, hk: Int32Array, hv: Int32Array, cap: i32, gen0: i32): void {
  for (let q: i32 = lo; q < hi; q++) {
    aStar(grid, W, H, qs[q * 2], qs[q * 2 + 1], g, stamp, from, hk, hv, cap, gen0 + q, out, q * ANSWER);
  }
}

/** A hash of the frame's answers (folded into the running hash by the caller). */
export function hashAnswers(out: Int32Array, Q: i32, h0: u32): u32 {
  let h: u32 = h0;
  for (let i: i32 = 0; i < Q * ANSWER; i++) h = mix(h, out[i] >>> 0);
  return h;
}
