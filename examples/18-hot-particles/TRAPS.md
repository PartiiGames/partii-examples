# Traps: fast particles in Hot TS

What keeps this loop 4x faster than Chrome's JIT, and what quietly takes it back to 1.3x. Example 16's
TRAPS.md has the general ones (`++` only on locals, `(a / b) | 0`, `heapBase`, threads need `npm run serve`).

1. **Keep each field in its own array (a structure of arrays).** `x[i]`, `y[i]`, `vx[i]`, `vy[i]` as four
   Int32Arrays walk memory in order, four particles per SIMD lane group. An array of records
   (`p[4 * i + 1]`) has a stride, and ptsc won't vectorize it.

2. **Index only by the loop counter.** ptsc's SIMD step needs `a[i]` for every access. A neighbour
   (`a[i - 1]`), a lookup (`a[idx[i]]`) or a value carried from the last particle (a running sum) keeps the
   loop scalar: still exact, but about 1.5x, not 4x.

3. **Integers vectorize; doubles don't (yet).** The Wasm SIMD step is i32 only. The same step in f64
   (`Float64Array`, `dt` as a float) ran about 1.2x faster than the JIT in Wasm and gained nothing from
   f64x2. Fixed point (1/256 px here) is exact everywhere and fast.

4. **No calls, early exits or inner loops in the step.** `break`, `return` or a helper call inside the
   loop stops the vectorizer (and, natively, the poll moves back to every iteration). Ifs are fine: they
   become masks.

5. **Don't load the module yourself without the twin.** `WebAssembly.instantiate` on `particles.hot.plain.wasm`
   runs the scalar module. `src/load.ts` picks `.plain.simd.wasm` where the engine validates Wasm SIMD, as
   ptsc's shim `load()` does.
