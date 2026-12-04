// @partii-hot
// Particles as a structure of arrays (one Int32Array per field), stepped in order: the kind of hot loop
// compiled code wins big on. Each particle reads and writes only its own slot, every field is an i32, and
// the loop walks memory in order, so ptsc turns the step into SIMD: four particles at a time in Wasm (the
// .simd.wasm twin) and in C. The same results as this file run as plain JavaScript, bit for bit.
// Positions are fixed point (1/256 of a pixel), so every step is integer math: exact everywhere.

/** One step: drag, gravity, move, bounce off the walls of a w x h box (both in 1/256 px). */
export function step(n: i32, x: Int32Array, y: Int32Array, vx: Int32Array, vy: Int32Array, w: i32, h: i32): void {
  for (let i: i32 = 0; i < n; i++) {
    let px: i32 = x[i];
    let py: i32 = y[i];
    let ux: i32 = vx[i] - (vx[i] >> 9);
    let uy: i32 = vy[i] + 3 - ((vy[i] + 3) >> 9);
    px = px + (ux >> 4);
    py = py + (uy >> 4);
    if (px < 0) { px = -px; ux = -ux; }
    if (px > w) { px = w + w - px; ux = -ux; }
    if (py < 0) { py = -py; uy = -uy; }
    if (py > h) { py = h + h - py; uy = -((uy * 13) >> 4); }
    x[i] = px;
    y[i] = py;
    vx[i] = ux;
    vy[i] = uy;
  }
}

/** Seeds n particles from an integer hash of `seed`: the same everywhere. */
export function seed(n: i32, x: Int32Array, y: Int32Array, vx: Int32Array, vy: Int32Array, w: i32, h: i32, seed0: u32): void {
  let s: u32 = seed0;
  for (let i: i32 = 0; i < n; i++) {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    const a: i32 = (s >>> 8) & 0xffff;
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    const b: i32 = (s >>> 8) & 0xffff;
    x[i] = Math.imul(a, w >> 16);
    y[i] = Math.imul(b, h >> 16);
    vx[i] = (b & 255) * 16 - 2048;
    vy[i] = (a & 255) * 16 - 2048;
  }
}

/** FNV-1a over every position: one number that says two runs agree. */
export function hash(n: i32, x: Int32Array, y: Int32Array): u32 {
  let h: u32 = 0x811c9dc5;
  for (let i: i32 = 0; i < n; i++) {
    h = Math.imul(h ^ x[i], 16777619) >>> 0;
    h = Math.imul(h ^ y[i], 16777619) >>> 0;
  }
  return h;
}
