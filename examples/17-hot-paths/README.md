# 17 · Pathfinding in Hot TS

Every frame, hundreds of units ask for a path across a big weighted map (roads, grass, mud, and
walls with doors that open and shut), like an RTS's move orders. It's written once in
**Partii Hot TS** (`src/paths.hot.ts`) and answered with A*. The same file runs as plain
JavaScript, compiles ahead of time to WebAssembly, and compiles to native C with Partii's compiler
(ptsc). All three give bit-identical results on every thread count. Threads split each frame's
queries and share one `WebAssembly.Memory`. Plus this device's guest.

## Run it

```sh
npm install
npm test        # Node and headless Chromium: the same hash from JS and Wasm at 1 and 3 threads, ~1 min
npm run serve   # the page (?route=js|wasm, ?threads=N, ?queries=N); not `npm run dev` (no threads there)
npm run paths -- wasm 6 256 120   # Node: route, threads, queries a frame, frames
npm run bench   # headless Chromium, JS vs Wasm in ABBA rounds (needs a quiet machine)
bash native/build.sh && native/out/paths-native 6 256 120   # native C (strict C11), same hash
```

`npm run hot` runs `get-ptsc.mjs`, which installs the pinned ptsc into `ptsc/` (gitignored): the Node
runner, its fetcher and `ptsc.wasm`, all from Partii's CDN and all sha256 checked. Then it compiles
`src/paths.hot.ts` into `src/hot/`: the plain JS, the Wasm and the shim that loads it.

## The search

- The grid: tile costs 1 (road), 2 (grass), 5 (mud), 0 (wall). Each wall segment has a door that
  opens and shuts every 30 frames. A shut door is a wall.
- A*: 8 directions with no corner cutting. A step costs 10 straight or 14 diagonal, times the cost
  of the tile it enters. The heuristic is octile distance.
- The open list is a binary heap in two `Int32Array`s (keys and tiles, ties broken by tile). The
  closed set is a stamp per tile (2·search = seen, 2·search+1 = closed), so nothing is cleared
  between searches.
- Each query's goal is within 48 tiles of its start. Each answer is the cost, the path length, a hash
  of the path's tiles, and the tiles expanded. The frame's answers fold into one running hash.

## Numbers

Frame time (256 paths on 512 x 512), compiled vs Chrome's JIT, the same file:

| Route | Threads | Chrome's JIT | Compiled | Compiled is |
|---|---|---|---|---|
| ptsc Wasm (same page) | 1 | 46.0 ms | 34.3 ms | 1.34x faster |
| ptsc Wasm (same page) | 6 | 9.41 ms | 7.05 ms | 1.33x faster |
| ptsc native C | 1 | 46.1 ms | 35.6 ms | 1.30x faster |
| ptsc native C | 6 | 9.38 ms | 7.09 ms | 1.32x faster |

The figures are the median frame in headless Chromium 159 (Playwright) on a 12-CPU Linux box, with
12 paired ABBA rounds per row. Native is clang 18 `-O3`, baseline x86-64, against the page's JIT on
the same box. Compiled was faster in 12 of 12 rounds in every row, with the same hash everywhere.
This is Partii's farm job d8f16563, 2026-12-04. The 1-minute load average was 0.40 and 0.97 at the start (each run aborts above 1) and 1.9-2.0
at the end; the start was clean, so the run stands.

Why only about 1.3x: A* spends its time on the heap's branches, which depend on the data, and on
loading the cost and stamp arrays. Chrome's JIT already compiles that well, and native C does no
better than Wasm. Loops like Partii's falling sand gain more (2-4x).

| File | What |
|---|---|
| `src/paths.hot.ts` | The hot code: grid, doors, queries, A*, the hash. |
| `src/world.ts` | The memory layout (handles above the module's `heapBase`), views, the frame's phases. |
| `src/team.ts` | The thread team: a leader and helpers on one control word (Atomics). |
| `src/leader.ts`, `src/helper.ts` | The page's workers. |
| `src/load.ts` | Picks the route: paths.hot.ts as JS, or ptsc's shim. |
| `bench/run.ts`, `bench/chrome.mjs` | Node and Chromium runs (`PATHS_ROUTES=js,native` for native). |
| `native/` | The native build: `build.sh` (ptsc's C) and the threaded driver. |

Read [TRAPS.md](TRAPS.md).
