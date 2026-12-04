// The world's memory: four Int32Arrays (x, y, vx, vy), 16-byte aligned, from the module's heap base,
// in one WebAssembly.Memory. Both routes use the same layout, so their hashes compare 1:1.
export interface Size { n: number; w: number; h: number; seed: number }
export interface Layout { x: number; y: number; vx: number; vy: number; bytes: number }
/** A 4096 x 2048 px box in 1/256 px (the hot file's fixed point). */
export const BOX = { w: 4096 << 8, h: 2048 << 8 };
export const SEED = 20261204;

export function layout(n: number, heapBase: number): Layout {
  let at = (heapBase + 15) & ~15;
  const take = () => { const o = at; at += (n * 4 + 15) & ~15; return o; };
  return { x: take(), y: take(), vx: take(), vy: take(), bytes: at };
}

export function memoryFor(L: Layout): WebAssembly.Memory {
  const pages = Math.ceil(L.bytes / 65536) + 1;
  return new WebAssembly.Memory({ initial: pages, maximum: pages });
}

export function views(L: Layout, n: number, memory: WebAssembly.Memory) {
  const b = memory.buffer;
  return { x: new Int32Array(b, L.x, n), y: new Int32Array(b, L.y, n), vx: new Int32Array(b, L.vx, n), vy: new Int32Array(b, L.vy, n) };
}
