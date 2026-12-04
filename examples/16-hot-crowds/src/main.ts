// The page: a crowd of agents finding their way to four exits through gates that open and close.
// The simulation runs in workers (src/leader.ts, src/helper.ts) on one shared WebAssembly.Memory;
// the page only draws from it. ?route=js runs crowd.hot.ts as plain JavaScript, ?route=wasm (the
// default) the same file compiled by ptsc. ?threads=N, ?agents=N. ?bench runs ?steps=N steps flat
// out and prints one CROWD_BENCH {json} line (bench/chrome.mjs reads it). Plus this device's guest.
import { heapBase, type Route } from "./load.ts";
import { createPartii, errorMessage } from "./partii";
import { layout, memoryFor, views } from "./world.ts";

const SHOWN = 4; // src/leader.ts: the step the page may draw
const hud = document.getElementById("hud")!;
const q = new URLSearchParams(location.search);
const route = (q.get("route") === "js" ? "js" : "wasm") as Route;
const bench = q.has("bench");
if (!crossOriginIsolated) {
  // Threads share memory only on a cross-origin-isolated page (COOP + COEP headers).
  hud.textContent = "This page needs cross-origin isolation for its threads.\nRun `npm run serve` (it sends the COOP/COEP headers), not `npm run dev`.";
  throw new Error("not cross-origin isolated");
}
const threads = Math.max(1, Math.min(Number(q.get("threads") ?? Math.min(6, navigator.hardwareConcurrency - 1)), 16));
const size = { W: Number(q.get("w") ?? 256), H: Number(q.get("h") ?? 256), agents: Number(q.get("agents") ?? 20000), seed: 20261204, threads };
const steps = Number(q.get("steps") ?? 600);
const L = layout(size, heapBase(route));
const memory = memoryFor(L, true);
const V = views(L, memory);
const leader = new Worker(new URL("./leader.ts", import.meta.url), { type: "module" });
leader.onerror = (e) => (hud.textContent = `The simulation stopped: ${e.message}`);
let last = { step: 0, ms: 0, hash: 0 };
leader.onmessage = (ev) => {
  const m = ev.data;
  if (m.t === "bench") {
    const ms: number[] = m.ms, s = [...ms].sort((a, b) => a - b), at = (f: number) => s[Math.min(s.length - 1, Math.floor(f * s.length))];
    const out = { ...size, route, threads, steps, hash: (m.hash >>> 0).toString(16).padStart(8, "0"), p50: +at(0.5).toFixed(3), p90: +at(0.9).toFixed(3), mean: +(ms.reduce((a, b) => a + b, 0) / ms.length).toFixed(3), ua: navigator.userAgent };
    console.log("CROWD_BENCH " + JSON.stringify(out));
    hud.textContent = `${route} · ${threads} thread(s) · ${size.agents} agents\n${steps} steps: median ${out.p50} ms a step\nhash ${out.hash}`;
  } else last = m;
};
leader.postMessage({ route, L, memory, steps, bench });

// Drawing: the map and the agents into a W x H image, scaled up by CSS.
const canvas = document.getElementById("view") as HTMLCanvasElement;
canvas.width = size.W;
canvas.height = size.H;
const g = canvas.getContext("2d")!;
const img = g.createImageData(size.W, size.H);
const px = new Uint32Array(img.data.buffer);
const TILE = [0xff2a2333, 0xff6b5d7a, 0xff58c06a, 0xff3a3acf]; // floor, wall, gate open, gate shut (ABGR)
const EXIT = [0xff4fc3ff, 0xff7af0a8, 0xffff9a6b, 0xffe06bff];
function draw() {
  const s = Atomics.load(V.ctl, SHOWN);
  if (s > 0) {
    for (let t = 0; t < px.length; t++) px[t] = TILE[V.map[t]] ?? 0xff000000;
    const X = V.px[s & 1], Y = V.py[s & 1];
    for (let i = 0; i < size.agents; i++) px[(Y[i] >> 8) * size.W + (X[i] >> 8)] = EXIT[V.goal[i] & 3];
    g.putImageData(img, 0, 0);
    if (!bench) hud.textContent = `${route} · ${threads} thread(s) · ${size.agents} agents\nstep ${last.step}: ${last.ms.toFixed(2)} ms\nhash ${(last.hash >>> 0).toString(16)}`;
  }
  requestAnimationFrame(draw);
}
if (!bench) requestAnimationFrame(draw);

// Partii: this device's guest. The crowd doesn't depend on it: with no config or no network the
// page runs the same and says so in the console.
try {
  createPartii()
    .ensurePlayer("Crowd watcher")
    .catch((err) => console.warn(`Partii offline: ${errorMessage(err)}`));
} catch (err) {
  console.warn(`Partii not configured: ${errorMessage(err)}`);
}
