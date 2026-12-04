# Traps: a crowd in Hot TS

Things that failed for us, mostly without an error.

1. **`npm run dev` has no threads.** SharedArrayBuffer needs a cross-origin-isolated page (COOP +
   COEP headers), and the Vite dev server here doesn't send them. The page says so and stops. Use
   `npm run serve` (it builds, then bench/serve.mjs sends both headers).

2. **Hot TS rejects `a[i]++` and `count[t]++`.** `++`/`--` only work on local variables. Write
   `a[i] = a[i] + 1`. ptsc prints the file:line.

3. **`/` between integers is an error in Hot TS.** Write `(a / b) | 0`. In JS a bare `/` makes a
   fraction, which compiled code can't follow.

4. **A helper thread that reads the barrier's counter after saying "ready" can miss the first
   step.** Then the run hangs: the leader waits for a helper that is waiting for the next step.
   Helpers start from generation 0 (src/team.ts); the hang only showed at 4+ threads, some runs.

5. **The game's arrays must start above the module's `heapBase`.** The compiled module keeps its
   constant tables below it. Read it from the shim (`heapBase`), not a hard-coded 1024: ptsc versions
   can move it.

6. **Post the Memory and handles to workers, never typed-array views.** Each thread makes its own
   views from its own `memory.buffer` (src/world.ts `views`). A view posted with its memory can
   arrive as a separate copy in some browsers, and the shim then refuses it.

7. **Compiled isn't automatically faster when the loop waits on memory.** Reading neighbours'
   positions through an index (`px[slots[s]]`) costs the same in Wasm and in Chrome's JIT: both wait
   for the cache. Copying positions into grid order once a step (`bin` writes `bx`, `by`) made the
   dense crowd 1.37x faster compiled, and the plain JS faster too.

8. **The page must not depend on Partii being configured.** With no `.env.staging` (a copy without
   dotfiles), `createPartii()` throws. The crowd runs anyway; the guest sign-in is wrapped.
