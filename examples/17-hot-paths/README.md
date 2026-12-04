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

Pending: the measured table (Chrome's JIT vs ptsc Wasm and native) from Partii's farm, with the gate
written before the data.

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
