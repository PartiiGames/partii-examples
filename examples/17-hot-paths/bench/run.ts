// The paths in Node: node --experimental-strip-types bench/run.ts [route js|wasm] [threads] [queries] [steps] [W] [H]
// Prints one PATHS {json} line: the running hash after the last frame and the frame times (median, p90).
import { Worker } from "node:worker_threads";
import { performance } from "node:perf_hooks";
import { init, layout, memoryFor, views } from "../src/world.ts";
import { hashAt, quit, run } from "../src/team.ts";
import { heapBase, load } from "./load.ts";

const [route = "js", T = "1", N = "256", S = "120", W = "512", H = "512"] = process.argv.slice(2);
const threads = Number(T), steps = Number(S);
const size = { W: Number(W), H: Number(H), queries: Number(N), seed: 20261204, threads };
const L = layout(size, heapBase(route));
const memory = memoryFor(L, true);
const { hot, module } = await load(route, memory);
const V = views(L, memory);
init(hot, L, V);
const helpers: Worker[] = [];
for (let i = 1; i < threads; i++) {
  const w = new Worker(new URL("./helper.ts", import.meta.url), { workerData: { route, L, memory, module, index: i, threads }, execArgv: process.execArgv });
  await new Promise((ok, no) => { w.once("message", ok); w.once("error", no); });
  w.on("error", (e) => { console.error(`helper ${i}:`, e); process.exit(1); });
  helpers.push(w);
}
const ms = run(hot, L, V, threads, 0, steps, () => performance.now());
quit(V);
await Promise.all(helpers.map((w) => new Promise((ok) => w.once("exit", ok))));
const q = (f: number) => [...ms].sort((a, b) => a - b)[Math.min(ms.length - 1, Math.floor(f * ms.length))];
const hash = hashAt(hot, L, V).toString(16).padStart(8, "0");
console.log("PATHS " + JSON.stringify({ route, threads, queries: size.queries, W: size.W, H: size.H, steps, hash, p50: +q(0.5).toFixed(3), p90: +q(0.9).toFixed(3), mean: +(ms.reduce((a, b) => a + b, 0) / ms.length).toFixed(3) }));
