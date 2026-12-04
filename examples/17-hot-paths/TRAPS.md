# Traps: pathfinding in Hot TS

Things that failed for us, mostly without an error. Example 16's TRAPS.md has the general ones
(threads need `npm run serve`, `++` only on locals, `(a / b) | 0`, `heapBase`, posting views).

1. **Clearing the search arrays between queries costs more than the search.** A 512 x 512 grid
   is 262,144 tiles, and a local query looks at a few thousand. Stamp each tile with the search's
   number instead (`stamp[u] === 2 * gen` means seen, `2 * gen + 1` closed). The number must grow
   across frames on each thread (`frame * queries + q + 1`), and 0 is never one, since memory starts zeroed.

2. **Ties in the heap must be broken the same way everywhere.** Equal f-scores popped in a
   different order give a different (equally short) path, and the hash differs. The heap compares
   (key, tile), so the order is fixed.

3. **Integer division in the heuristic was 7% of the time.** Computing `(tile / W) | 0` for every
   neighbour cost the same in JS, Wasm and C. The search keeps each tile's (x, y) instead: one
   division per expanded tile, none per neighbour. Every route got about 20% faster, with the same hash.

4. **Random start and goal anywhere on a big grid is not a game's workload.** Paths across the whole
   map expand most of it and take seconds a frame. Real move orders are local, so goals here are
   within 48 tiles of the start (`REACH`).

5. **The heap can run out.** It holds 2 x W x H entries per thread. A search that fills it answers
   `HEAP_FULL` (cost -2), the same in every engine, instead of writing past it.
