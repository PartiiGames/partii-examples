// @partii-hot
// A crowd with pathfinding in Partii Hot TS: the same file runs as plain JavaScript (the dev loop,
// Chrome's JIT) and compiles ahead of time to Wasm (ptsc), with bit-identical results.
//
// The world: a W x H tile map (walls, pillars, and gates that open and close), four exits, and N
// agents. Every REFLOW steps the gates flip and each exit's flow field is rebuilt (a breadth-first
// search from the exit: the pathfinding). Every step each agent steers down its exit's field, keeps
// apart from its neighbours (a per-tile grid of agents: the crowd), and slides along walls. An agent
// that reaches its exit comes back at a spawn tile. All integer maths, so every engine agrees.
//
// Threads: flowField runs one exit per thread; stepAgents runs a range of agents per thread (each
// agent reads only the previous step's positions and writes its own next ones); bin runs on one.

/** Fixed point: 256 units per tile. */
export const FP: i32 = 256;
/** Exits (one flow field each). */
export const EXITS: i32 = 4;
/** The gates flip and the flow fields are rebuilt every REFLOW steps. */
export const REFLOW: i32 = 240;
/** Tile kinds in the map. */
export const FLOOR: i32 = 0;
export const WALL: i32 = 1;
export const GATE_OPEN: i32 = 2;
export const GATE_SHUT: i32 = 3;

const RADIUS: i32 = 112; // personal space, in FP units (under half a tile)
const R2: i32 = RADIUS * RADIUS;
const MAX_NEAR: i32 = 24; // neighbours looked at per agent (in grid order: the same everywhere)
const SPEED: i32 = 40; // desired speed, FP units a step
const VMAX: i32 = 56;
const FAR: i32 = 0x3fffffff; // no path
const NONE: i32 = 8; // direction code: no way on (a wall, or the exit itself)

// Direction codes 0-7: E, NE, N, NW, W, SW, S, SE (unit steps; diagonals scaled to ~1/sqrt2).
const DX: Int32Array = new Int32Array([1, 1, 0, -1, -1, -1, 0, 1, 0]);
const DY: Int32Array = new Int32Array([0, -1, -1, -1, 0, 1, 1, 1, 0]);
const DVX: Int32Array = new Int32Array([256, 181, 0, -181, -256, -181, 0, 181, 0]);
const DVY: Int32Array = new Int32Array([0, -181, -256, -181, 0, 181, 256, 181, 0]);

/** A 32-bit hash (integer only; the same in JS and Wasm). */
export function mix(a: u32, b: u32): u32 {
  let h: u32 = Math.imul(a ^ 0x9e3779b9, 0x85ebca6b) >>> 0;
  h = (h ^ (h >>> 13) ^ b) >>> 0;
  h = Math.imul(h, 0xc2b2ae35) >>> 0;
  return (h ^ (h >>> 16)) >>> 0;
}

function solid(t: i32): bool {
  return t === WALL || t === GATE_SHUT;
}

/**
 * The map: a border wall, four exits (the middle of each side), pillars and wall segments from
 * `seed`, and gates (doors in the wall segments) that start open. Fills `map` (W * H tiles).
 */
export function genMap(map: Uint8Array, W: i32, H: i32, seed: u32): void {
  for (let y: i32 = 0; y < H; y++) {
    for (let x: i32 = 0; x < W; x++) {
      map[y * W + x] = x === 0 || y === 0 || x === W - 1 || y === H - 1 ? WALL : FLOOR;
    }
  }
  // Wall segments with a gate in the middle, on a coarse lattice.
  const step: i32 = 24;
  for (let cy: i32 = step; cy < H - step; cy += step) {
    for (let cx: i32 = step; cx < W - step; cx += step) {
      const r: u32 = mix(seed, (cy * W + cx) >>> 0);
      const len: i32 = 8 + (r & 7);
      if ((r & 256) !== 0) {
        for (let k: i32 = 0; k < len; k++) {
          const t: i32 = cy * W + cx + k;
          map[t] = k === len >> 1 || k === (len >> 1) + 1 ? GATE_OPEN : WALL;
        }
      } else {
        for (let k: i32 = 0; k < len; k++) {
          const t: i32 = (cy + k) * W + cx;
          map[t] = k === len >> 1 || k === (len >> 1) + 1 ? GATE_OPEN : WALL;
        }
      }
    }
  }
  // Pillars: 2 x 2 blocks, scattered.
  const pillars: i32 = ((W * H) / 400) | 0;
  for (let p: i32 = 0; p < pillars; p++) {
    const r: u32 = mix(seed ^ 0x51ed27, p >>> 0);
    const x: i32 = 2 + ((r & 0xffff) % (W - 5));
    const y: i32 = 2 + ((r >>> 16) % (H - 5));
    for (let k: i32 = 0; k < 4; k++) {
      const t: i32 = (y + (k >> 1)) * W + x + (k & 1);
      if (map[t] === FLOOR) map[t] = WALL;
    }
  }
  // Keep the exits and the tiles in front of them clear.
  for (let e: i32 = 0; e < EXITS; e++) {
    const t: i32 = exitTile(e, W, H);
    const ex: i32 = t % W;
    const ey: i32 = (t / W) | 0;
    for (let dy: i32 = -3; dy <= 3; dy++) {
      for (let dx: i32 = -3; dx <= 3; dx++) {
        const x: i32 = ex + dx;
        const y: i32 = ey + dy;
        if (x > 0 && y > 0 && x < W - 1 && y < H - 1) map[y * W + x] = FLOOR;
      }
    }
    map[t] = FLOOR;
  }
}

/** Exit e's tile: the middle of the east, north, west and south walls. */
export function exitTile(e: i32, W: i32, H: i32): i32 {
  if (e === 0) return (H >> 1) * W + W - 1;
  if (e === 1) return W >> 1;
  if (e === 2) return (H >> 1) * W;
  return (H - 1) * W + (W >> 1);
}

/** Flip every gate (open <-> shut). Run on one thread, before the flow fields. */
export function flipGates(map: Uint8Array, n: i32): void {
  for (let t: i32 = 0; t < n; t++) {
    const k: i32 = map[t];
    if (k === GATE_OPEN) map[t] = GATE_SHUT;
    else if (k === GATE_SHUT) map[t] = GATE_OPEN;
  }
}

/**
 * Exit e's flow field: a breadth-first search from the exit over floor tiles (4-neighbour steps),
 * then each tile's direction (dir[off + t], 0-7, or NONE) toward the neighbour (8-neighbour, no
 * corner cutting) nearest the exit. `dist` and `queue` are this thread's W * H scratch.
 */
export function flowField(map: Uint8Array, W: i32, H: i32, e: i32, dist: Int32Array, queue: Int32Array, dir: Uint8Array, off: i32): void {
  const n: i32 = W * H;
  for (let t: i32 = 0; t < n; t++) dist[t] = FAR;
  const start: i32 = exitTile(e, W, H);
  dist[start] = 0;
  queue[0] = start;
  let head: i32 = 0;
  let tail: i32 = 1;
  while (head < tail) {
    const t: i32 = queue[head++];
    const d: i32 = dist[t] + 1;
    const x: i32 = t % W;
    if (x + 1 < W && !solid(map[t + 1]) && dist[t + 1] > d) {
      dist[t + 1] = d;
      queue[tail++] = t + 1;
    }
    if (x > 0 && !solid(map[t - 1]) && dist[t - 1] > d) {
      dist[t - 1] = d;
      queue[tail++] = t - 1;
    }
    if (t + W < n && !solid(map[t + W]) && dist[t + W] > d) {
      dist[t + W] = d;
      queue[tail++] = t + W;
    }
    if (t >= W && !solid(map[t - W]) && dist[t - W] > d) {
      dist[t - W] = d;
      queue[tail++] = t - W;
    }
  }
  for (let y: i32 = 0; y < H; y++) {
    for (let x: i32 = 0; x < W; x++) {
      const t: i32 = y * W + x;
      let best: i32 = NONE;
      let bd: i32 = dist[t];
      if (bd > 0 && bd < FAR) {
        for (let k: i32 = 0; k < 8; k++) {
          const nx: i32 = x + DX[k];
          const ny: i32 = y + DY[k];
          if (nx < 0 || ny < 0 || nx >= W || ny >= H) continue;
          if ((k & 1) !== 0 && (solid(map[y * W + nx]) || solid(map[ny * W + x]))) continue; // no corner cutting
          const nd: i32 = dist[ny * W + nx];
          if (nd < bd) {
            bd = nd;
            best = k;
          }
        }
      }
      dir[off + t] = best;
    }
  }
}

/**
 * Agents 0..n into the grid: `start` (W * H + 1 entries) gets each tile's first slot in `slots`,
 * `slots` (n) the agents in tile order, then id order; `bx`, `by` their positions in that order (so
 * the neighbour scan reads memory in a row, not all over), `slotOf` each agent's slot. `count` is
 * W * H scratch. One thread.
 */
export function bin(px: Int32Array, py: Int32Array, n: i32, W: i32, H: i32, start: Int32Array, slots: Int32Array, count: Int32Array, bx: Int32Array, by: Int32Array, slotOf: Int32Array): void {
  const tiles: i32 = W * H;
  for (let t: i32 = 0; t < tiles; t++) count[t] = 0;
  for (let i: i32 = 0; i < n; i++) {
    const t: i32 = (py[i] >> 8) * W + (px[i] >> 8);
    count[t] = count[t] + 1;
  }
  let s: i32 = 0;
  for (let t: i32 = 0; t < tiles; t++) {
    start[t] = s;
    s += count[t];
    count[t] = start[t];
  }
  start[tiles] = s;
  for (let i: i32 = 0; i < n; i++) {
    const t: i32 = (py[i] >> 8) * W + (px[i] >> 8);
    const at: i32 = count[t];
    slots[at] = i;
    bx[at] = px[i];
    by[at] = py[i];
    slotOf[i] = at;
    count[t] = at + 1;
  }
}

/** A spawn tile for agent i at `step`: a floor tile in the middle band of the map, away from the exits. */
function spawnTile(map: Uint8Array, W: i32, H: i32, i: i32, step: i32): i32 {
  for (let k: i32 = 0; k < 64; k++) {
    const r: u32 = mix((i * 64 + k) >>> 0, step >>> 0);
    const x: i32 = (W >> 2) + ((r & 0xffff) % (W >> 1));
    const y: i32 = (H >> 2) + ((r >>> 16) % (H >> 1));
    if (map[y * W + x] === FLOOR) return y * W + x;
  }
  return (H >> 1) * W + (W >> 1);
}

/** Places agents 0..n at spawn tiles with exits from their ids. */
export function initAgents(map: Uint8Array, W: i32, H: i32, n: i32, px: Int32Array, py: Int32Array, vx: Int32Array, vy: Int32Array, goal: Uint8Array): void {
  for (let i: i32 = 0; i < n; i++) {
    const t: i32 = spawnTile(map, W, H, i, 0);
    const r: u32 = mix(i >>> 0, 0x2545f491);
    px[i] = (t % W) * FP + 16 + ((r & 0xff) % 224);
    py[i] = ((t / W) | 0) * FP + 16 + (((r >>> 8) & 0xff) % 224);
    vx[i] = 0;
    vy[i] = 0;
    goal[i] = (r >>> 24) & 3;
  }
}

/**
 * One step for agents lo..hi: read this step's positions and velocities (px, py, vx, vy), write the
 * next ones (qx, qy, wx, wy). Steering: toward the exit along the flow field, apart from up to
 * MAX_NEAR neighbours in the 3 x 3 tiles around, and blocked by solid tiles one axis at a time.
 */
export function stepAgents(
  lo: i32,
  hi: i32,
  step: i32,
  map: Uint8Array,
  W: i32,
  H: i32,
  dir: Uint8Array,
  start: Int32Array,
  slots: Int32Array,
  bx: Int32Array,
  by: Int32Array,
  slotOf: Int32Array,
  px: Int32Array,
  py: Int32Array,
  vx: Int32Array,
  vy: Int32Array,
  qx: Int32Array,
  qy: Int32Array,
  wx: Int32Array,
  wy: Int32Array,
  goal: Uint8Array,
): void {
  const WH: i32 = W * H;
  for (let i: i32 = lo; i < hi; i++) {
    const x: i32 = px[i];
    const y: i32 = py[i];
    const tx: i32 = x >> 8;
    const ty: i32 = y >> 8;
    const g: i32 = goal[i];
    const d: i32 = dir[g * WH + ty * W + tx];
    const et: i32 = exitTile(g, W, H);
    const ex: i32 = et % W;
    const ey: i32 = (et / W) | 0;
    if (tx - ex <= 1 && ex - tx <= 1 && ty - ey <= 1 && ey - ty <= 1) {
      // Out: back in at a spawn tile, with a new exit.
      const t: i32 = spawnTile(map, W, H, i, step);
      const r: u32 = mix(i >>> 0, step >>> 0);
      qx[i] = (t % W) * FP + 16 + ((r & 0xff) % 224);
      qy[i] = ((t / W) | 0) * FP + 16 + (((r >>> 8) & 0xff) % 224);
      wx[i] = 0;
      wy[i] = 0;
      goal[i] = (r >>> 24) & 3;
      continue;
    }
    let ax: i32 = (DVX[d] * SPEED) >> 8;
    let ay: i32 = (DVY[d] * SPEED) >> 8;
    if (d === NONE) {
      // Off the field (a gate shut around it): drift toward the tile centre.
      ax = ((tx * FP + 128 - x) >> 3);
      ay = ((ty * FP + 128 - y) >> 3);
    }
    // Separation.
    let sx: i32 = 0;
    let sy: i32 = 0;
    let near: i32 = 0;
    const mine: i32 = slotOf[i];
    const y0: i32 = ty > 0 ? ty - 1 : 0;
    const y1: i32 = ty < H - 1 ? ty + 1 : H - 1;
    const x0: i32 = tx > 0 ? tx - 1 : 0;
    const x1: i32 = tx < W - 1 ? tx + 1 : W - 1;
    for (let cy: i32 = y0; cy <= y1 && near < MAX_NEAR; cy++) {
      for (let cx: i32 = x0; cx <= x1 && near < MAX_NEAR; cx++) {
        const c: i32 = cy * W + cx;
        const e: i32 = start[c + 1];
        for (let s: i32 = start[c]; s < e && near < MAX_NEAR; s++) {
          if (s === mine) continue;
          const dx: i32 = x - bx[s];
          const dy: i32 = y - by[s];
          if (dx >= RADIUS || dx <= -RADIUS || dy >= RADIUS || dy <= -RADIUS) continue;
          const d2: i32 = dx * dx + dy * dy;
          if (d2 >= R2) continue;
          near++;
          const w: i32 = R2 - d2;
          if (d2 === 0) {
            // Same spot: split by id.
            sx += slots[s] < i ? 24 : -24;
            continue;
          }
          sx += (dx * w) >> 12;
          sy += (dy * w) >> 12;
        }
      }
    }
    // Blend toward desired + push, clamp.
    let nvx: i32 = (vx[i] * 3 + ax + sx) >> 2;
    let nvy: i32 = (vy[i] * 3 + ay + sy) >> 2;
    nvx = Math.max(-VMAX, Math.min(VMAX, nvx));
    nvy = Math.max(-VMAX, Math.min(VMAX, nvy));
    // Move one axis at a time; a solid tile stops that axis.
    let nx: i32 = x + nvx;
    if (nx < FP || nx >= (W - 1) * FP || solid(map[ty * W + (nx >> 8)])) {
      nx = x;
      nvx = 0;
    }
    let ny: i32 = y + nvy;
    if (ny < FP || ny >= (H - 1) * FP || solid(map[(ny >> 8) * W + (nx >> 8)])) {
      ny = y;
      nvy = 0;
    }
    // A gate that shut on an agent: it stays where it is until the gate opens.
    qx[i] = nx;
    qy[i] = ny;
    wx[i] = nvx;
    wy[i] = nvy;
  }
}

/** A hash of every agent's position, velocity and exit (the exactness check). */
export function hashAgents(px: Int32Array, py: Int32Array, vx: Int32Array, vy: Int32Array, goal: Uint8Array, n: i32): u32 {
  let h: u32 = 2166136261;
  for (let i: i32 = 0; i < n; i++) {
    h = mix(h, px[i] >>> 0);
    h = mix(h, py[i] >>> 0);
    h = mix(h, ((vx[i] & 0xffff) | (vy[i] << 16)) >>> 0);
    h = mix(h, goal[i] >>> 0);
  }
  return h;
}
