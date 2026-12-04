# 16 · A crowd in Hot TS

Thousands of agents finding their way to four exits through gates that open and close, written
once in **Partii Hot TS** (`src/crowd.hot.ts`). The same file runs as plain JavaScript and compiles
ahead of time to WebAssembly with Partii's compiler (ptsc), with bit-identical results on every
thread count. The pathfinding: one breadth-first flow field per exit, rebuilt when the gates flip.
The crowd: each agent steers down its field and keeps apart from its neighbours, found through a
per-tile grid. Threads share one `WebAssembly.Memory`. Plus this device's guest.

## Run it

```sh
npm install
npm test        # Node and headless Chromium: the same hash from JS and Wasm at 1 and 3 threads, ~1 min
npm run serve   # the page (?route=js|wasm, ?threads=N, ?agents=N); not `npm run dev` (no threads there)
npm run crowd -- wasm 6 20000 600   # Node: route, threads, agents, steps
npm run bench   # headless Chromium, JS vs Wasm in ABBA rounds (needs a quiet machine)
```

`npm run hot` fetches the pinned ptsc (`ptsc/`, from Partii's CDN, sha256 checked) and compiles
`src/crowd.hot.ts` into `src/hot/`: the plain JS, the Wasm and the shim that loads it.

## Numbers

Step time of the simulation, compiled (ptsc Wasm) vs Chrome's JIT on the same page, the same file:

PENDING (measured on Linux, headless Chromium, paired rounds; filled in from the gate's run)

| File | What |
|---|---|
| `src/crowd.hot.ts` | The hot code: map, gates, flow fields, the grid, the agent step, the hash. |
| `src/world.ts` | The memory layout (handles above the module's `heapBase`), views, phases. |
| `src/team.ts` | The thread team: a leader and helpers on one control word (Atomics). |
| `src/leader.ts`, `src/helper.ts` | The page's workers. |
| `src/load.ts` | Picks the route: crowd.hot.ts as JS, or ptsc's shim. |
| `bench/run.ts`, `bench/chrome.mjs` | Node and Chromium runs. |

Read [TRAPS.md](TRAPS.md).
