// The leader thread (a worker, since it blocks on Atomics.wait): loads the module, makes the world,
// starts the helpers, then steps. Live mode: about 60 steps a second, publishing the step number
// for the page to draw. Bench mode: `steps` steps as fast as it can, then posts the times and hash.
import { attach, compile, type Route } from "./load.ts";
import { hashAt, quit, run } from "./team.ts";
import { init, views, type Layout } from "./world.ts";

interface Start {
  route: Route;
  L: Layout;
  memory: WebAssembly.Memory;
  steps: number;
  bench: boolean;
}
export const SHOWN = 4; // ctl word: the step whose positions the page may draw

onmessage = async (ev: MessageEvent<Start>) => {
  const { route, L, memory, steps, bench } = ev.data;
  const threads = L.size.threads;
  const module = route === "wasm" ? await compile() : undefined;
  const hot = attach(route, memory, module);
  const V = views(L, memory);
  init(hot, L, V);
  const helpers: Worker[] = [];
  for (let i = 1; i < threads; i++) {
    const w = new Worker(new URL("./helper.ts", import.meta.url), { type: "module" });
    const ready = new Promise<void>((ok, no) => {
      w.onmessage = () => ok();
      w.onerror = (e) => no(new Error(`helper ${i}: ${e.message}`));
    });
    w.postMessage({ route, L, memory, module, index: i, threads });
    await ready;
    helpers.push(w);
  }
  if (bench) {
    const ms = run(hot, L, V, threads, 0, steps, () => performance.now());
    quit(V);
    postMessage({ t: "bench", ms, hash: hashAt(hot, L, V, steps) });
    return;
  }
  const tick = new Int32Array(new SharedArrayBuffer(4));
  for (let s = 0; ; s++) {
    const t0 = performance.now();
    const [ms] = run(hot, L, V, threads, s, s + 1, () => performance.now());
    Atomics.store(V.ctl, SHOWN, s + 1);
    if (s % 30 === 0) postMessage({ t: "live", step: s + 1, ms, hash: hashAt(hot, L, V, s + 1) });
    Atomics.wait(tick, 0, 0, Math.max(0, 16 - (performance.now() - t0)));
  }
};
