// node --experimental-strip-types bench/run.ts <js|wasm|wasm-scalar> [n=100000] [steps=1000]
// The particles in Node (V8, the engine in Chrome): plain JS, ptsc's SIMD twin, or its scalar module.
// Prints PARTICLES {route, variant, n, steps, hash, p50} (ms a step, timed in blocks of 10).
import { readFileSync } from "node:fs";
import { performance } from "node:perf_hooks";
import * as plain from "../src/particles.hot.ts";
import { BOX, layout, memoryFor, SEED, views } from "../src/world.ts";
const [route = "wasm", N = "100000", S = "1000"] = process.argv.slice(2);
const n = Number(N), steps = Number(S);
// @ts-ignore: ptsc's shim is generated JavaScript (npm run hot)
const shim: any = route === "js" ? null : await import("../src/hot/particles.hot.js");
const L = layout(n, shim ? shim.heapBase : 1024);
const memory = memoryFor(L);
const V = views(L, n, memory);
let hot: typeof plain = plain, variant = "js";
if (shim) {
  variant = route === "wasm-scalar" ? "wasm" : "wasm-simd";
  const file = new URL(`../src/hot/particles.hot.${variant === "wasm" ? "plain" : "plain.simd"}.wasm`, import.meta.url);
  shim.attach(new WebAssembly.Module(readFileSync(file)), memory);
  hot = shim;
}
hot.seed(n, V.x, V.y, V.vx, V.vy, BOX.w, BOX.h, SEED);
const ms: number[] = [];
for (let s = 0; s < steps; s += 10) {
  const t0 = performance.now();
  for (let k = 0; k < 10; k++) hot.step(n, V.x, V.y, V.vx, V.vy, BOX.w, BOX.h);
  ms.push((performance.now() - t0) / 10);
}
ms.sort((a, b) => a - b);
console.log("PARTICLES " + JSON.stringify({ route, variant, n, steps, hash: (hot.hash(n, V.x, V.y) >>> 0).toString(16).padStart(8, "0"), p50: +ms[ms.length >> 1].toFixed(4) }));
