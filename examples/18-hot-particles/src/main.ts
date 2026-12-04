// The page: n particles falling and bouncing in a box, stepped on this thread and drawn every frame.
// ?route=js runs particles.hot.ts as plain JavaScript (Chrome's JIT), ?route=wasm (the default) the same
// file compiled by ptsc (the SIMD twin where the browser runs Wasm SIMD; ?simd=0 the scalar module).
// ?n=N particles. ?bench runs ?steps=N steps flat out, timed in blocks of ?block=K steps, and prints one
// PARTICLES_BENCH {json} line (bench/chrome.mjs reads it). Plus this device's guest.
import { attach, heapBase, type Route } from "./load.ts";
import { createPartii, errorMessage } from "./partii";
import { BOX, layout, memoryFor, SEED, views } from "./world.ts";

const hud = document.getElementById("hud")!;
const q = new URLSearchParams(location.search);
const route = (q.get("route") === "js" ? "js" : "wasm") as Route;
const bench = q.has("bench");
const n = Math.max(4, Number(q.get("n") ?? 100000));
const L = layout(n, heapBase(route));
const memory = memoryFor(L);
const V = views(L, n, memory);
async function start() {
  const { hot, variant } = await attach(route, memory, q.get("simd") !== "0");
  hot.seed(n, V.x, V.y, V.vx, V.vy, BOX.w, BOX.h, SEED);
  const step = () => hot.step(n, V.x, V.y, V.vx, V.vy, BOX.w, BOX.h);

  if (bench) {
    const steps = Number(q.get("steps") ?? 1000), block = Math.max(1, Number(q.get("block") ?? 10));
    const ms: number[] = [];
    for (let s = 0; s < steps; s += block) {
      const t0 = performance.now();
      for (let k = 0; k < block; k++) step();
      ms.push((performance.now() - t0) / block);
    }
    const sorted = [...ms].sort((a, b) => a - b);
    const out = { route, variant, n, steps, hash: (hot.hash(n, V.x, V.y) >>> 0).toString(16).padStart(8, "0"), p50: +sorted[sorted.length >> 1].toFixed(4), ua: navigator.userAgent };
    console.log("PARTICLES_BENCH " + JSON.stringify(out));
    hud.textContent = `${variant} · ${n} particles\n${steps} steps: median ${out.p50} ms a step\nhash ${out.hash}`;
  } else {
    // Drawing: one pixel per particle into a 1024 x 512 image (the box is 4096 x 2048 px).
    const canvas = document.getElementById("view") as HTMLCanvasElement;
    canvas.width = 1024;
    canvas.height = 512;
    const g = canvas.getContext("2d")!;
    const img = g.createImageData(1024, 512);
    const px = new Uint32Array(img.data.buffer);
    let frame = 0, last = 0;
    const draw = () => {
      const t0 = performance.now();
      step();
      last = 0.9 * last + 0.1 * (performance.now() - t0);
      px.fill(0xff1c1214);
      for (let i = 0; i < n; i++) {
        const xx = V.x[i] >> 10, yy = V.y[i] >> 10;
        if (xx >= 0 && xx < 1024 && yy >= 0 && yy < 512) px[yy * 1024 + xx] = 0xff4fc3ff + ((i & 7) << 13);
      }
      g.putImageData(img, 0, 0);
      if (++frame % 10 === 0) hud.textContent = `${variant} · ${n} particles\nstep ${frame}: ${last.toFixed(3)} ms\nhash ${(hot.hash(n, V.x, V.y) >>> 0).toString(16)}`;
      requestAnimationFrame(draw);
    };
    requestAnimationFrame(draw);
  }
}
start().catch((err) => (hud.textContent = `The particles stopped: ${errorMessage(err)}`));

// Partii: this device's guest. The particles don't depend on it: with no config or no network the page
// runs the same and says so in the console.
try {
  createPartii()
    .ensurePlayer("Particle watcher")
    .catch((err) => console.warn(`Partii offline: ${errorMessage(err)}`));
} catch (err) {
  console.warn(`Partii not configured: ${errorMessage(err)}`);
}
