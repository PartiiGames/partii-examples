// The page: every frame, many units ask for a path across a big weighted map (roads, grass, mud,
// walls with doors that open and shut), answered with A*. The searches run in workers
// (src/leader.ts, src/helper.ts) on one shared WebAssembly.Memory; the page only draws from it: the
// map, and the tiles each search looked at last frame. ?route=js runs paths.hot.ts as plain
// JavaScript, ?route=wasm (the default) the same file compiled by ptsc. ?threads=N, ?queries=N.
// ?bench runs ?steps=N frames flat out and prints one PATHS_BENCH {json} line (bench/chrome.mjs
// reads it). Plus this device's guest.
import { heapBase, type Route } from "./load.ts";
import { createPartii, errorMessage } from "./partii";
import { layout, memoryFor, views } from "./world.ts";

const SHOWN = 4; // src/leader.ts: frames done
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
const size = { W: Number(q.get("w") ?? 512), H: Number(q.get("h") ?? 512), queries: Number(q.get("queries") ?? 256), seed: 20261204, threads };
const steps = Number(q.get("steps") ?? 120);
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
    console.log("PATHS_BENCH " + JSON.stringify(out));
    hud.textContent = `${route} · ${threads} thread(s) · ${size.queries} paths a frame\n${steps} frames: median ${out.p50} ms a frame\nhash ${out.hash}`;
  } else last = m;
};
leader.postMessage({ route, L, memory, steps, bench });

// Drawing: the map (by tile cost) and the tiles last frame's searches looked at, scaled up by CSS.
const canvas = document.getElementById("view") as HTMLCanvasElement;
canvas.width = size.W;
canvas.height = size.H;
const g = canvas.getContext("2d")!;
const img = g.createImageData(size.W, size.H);
const px = new Uint32Array(img.data.buffer);
const TILE: Record<number, number> = { 0: 0xff5d4a4a, 1: 0xff8fb7c9, 2: 0xff4f8a4a, 5: 0xff2f4a6b, 128: 0xff3a3acf }; // wall, road, grass, mud, shut door (ABGR)
function draw() {
  const f = Atomics.load(V.ctl, SHOWN);
  if (f > 0) {
    const fresh = 2 * ((f - 1) * size.queries + 1); // stamps of last frame's searches (src/world.ts answerShare)
    for (let t = 0; t < px.length; t++) {
      let c = TILE[V.grid[t]] ?? 0xff000000;
      for (let k = 0; k < threads; k++) if (V.stamp[k][t] >= fresh) c = 0xffffd27a;
      px[t] = c;
    }
    for (let i = 0; i < size.queries; i++) {
      px[V.qs[2 * i]] = 0xff7af0a8;
      px[V.qs[2 * i + 1]] = 0xffe06bff;
    }
    g.putImageData(img, 0, 0);
    if (!bench) hud.textContent = `${route} · ${threads} thread(s) · ${size.queries} paths a frame\nframe ${last.step}: ${last.ms.toFixed(2)} ms\nhash ${(last.hash >>> 0).toString(16)}`;
  }
  requestAnimationFrame(draw);
}
if (!bench) requestAnimationFrame(draw);

// Partii: this device's guest. The paths don't depend on it: with no config or no network the
// page runs the same and says so in the console.
try {
  createPartii()
    .ensurePlayer("Pathfinder")
    .catch((err) => console.warn(`Partii offline: ${errorMessage(err)}`));
} catch (err) {
  console.warn(`Partii not configured: ${errorMessage(err)}`);
}
