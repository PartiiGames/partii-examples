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

`npm run hot` runs `get-ptsc.mjs`, which installs the pinned ptsc into `ptsc/` (gitignored): the Node
runner, its fetcher and `ptsc.wasm`, all from Partii's CDN and all sha256 checked. A new ptsc is a new
`VERSION` and new hashes in `get-ptsc.mjs`. Then it compiles
`src/crowd.hot.ts` into `src/hot/`: the plain JS, the Wasm and the shim that loads it.

## Numbers

Step time of the simulation, compiled (ptsc Wasm) vs Chrome's JIT on the same page, the same file:

| Crowd | Threads | Chrome's JIT | ptsc Wasm | Compiled is |
|---|---|---|---|---|
| 20,000 agents, 256 x 256 | 1 | 6.80 ms | 5.46 ms | 1.25x faster |
| 20,000 agents, 256 x 256 | 6 | 1.87 ms | 1.45 ms | 1.29x faster |
| 50,000 agents, 160 x 160 (dense) | 1 | 32.1 ms | 23.9 ms | 1.34x faster |
| 50,000 agents, 160 x 160 (dense) | 6 | 6.86 ms | 4.91 ms | 1.40x faster |

Median step time, headless Chromium 159 (Playwright) on a 12-CPU Linux box, 12 paired rounds per
row in ABBA order; Wasm was faster in 12 of 12 rounds in every row, with the same hash on both
routes. Partii's farm job e79945b3, 2026-12-04; the 1-minute load average was 0.98 and 0.88 at the
start (each run aborts above 1).

Why only about 1.3x: most of a step is reading neighbours' positions, which waits on memory the
same way in Wasm and in the JIT (TRAPS.md 7). The flow-field rebuilds, pure integer work, run about
2.9x faster compiled. Loops like Partii's falling sand gain more (2-4x).

### Native

The same file as native code: ptsc's C (`bash native/build.sh`: strict C11, `-Wall -Wextra -Werror`,
clean with gcc and clang), run by a small threaded driver (`native/crowd-native.c`, the same phases as
`src/team.ts`). Desktop and console exports take this route. It gives the same hashes.

| Crowd | Threads | Chrome's JIT | ptsc native | Native is |
|---|---|---|---|---|
| 20,000 agents, 256 x 256 | 1 | 6.78 ms | 4.99 ms | 1.36x faster |
| 20,000 agents, 256 x 256 | 6 | 1.90 ms | 1.06 ms | 1.79x faster |
| 50,000 agents, 160 x 160 (dense) | 1 | 32.7 ms | 22.1 ms | 1.48x faster |
| 50,000 agents, 160 x 160 (dense) | 6 | 6.85 ms | 4.24 ms | 1.62x faster |

Chrome's JIT on the page against the native binary on the same 12-CPU box: clang 18 `-O3`, baseline
x86-64, 12 paired ABBA rounds per row. Native was faster in 12 of 12 rounds in every row. Partii's
farm job 7181571e, 2026-12-04; the 1-minute load average was 0.20 and 0.89 at the start. It's the
same memory wall: native gains a little more than Wasm, not the 2-4x of the falling sand.

| File | What |
|---|---|
| `src/crowd.hot.ts` | The hot code: map, gates, flow fields, the grid, the agent step, the hash. |
| `src/world.ts` | The memory layout (handles above the module's `heapBase`), views, phases. |
| `src/team.ts` | The thread team: a leader and helpers on one control word (Atomics). |
| `src/leader.ts`, `src/helper.ts` | The page's workers. |
| `src/load.ts` | Picks the route: crowd.hot.ts as JS, or ptsc's shim (with the SIMD twin, `.shared.simd.wasm`, where ptsc made one and the browser runs Wasm SIMD). |
| `bench/run.ts`, `bench/chrome.mjs` | Node and Chromium runs (`CROWD_ROUTES=js,native` for native). |
| `native/` | The native build: `build.sh` (ptsc's C) and the threaded driver. |

Read [TRAPS.md](TRAPS.md).
