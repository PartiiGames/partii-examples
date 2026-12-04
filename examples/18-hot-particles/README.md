# 18 · Particles in Hot TS: 4x Chrome's JIT

A hundred thousand particles falling and bouncing in a box, written once in **Partii Hot TS**
(`src/particles.hot.ts`). The same file runs as plain JavaScript and compiles ahead of time with
Partii's compiler (ptsc) to WebAssembly and to native C, with bit-identical results. This is the kind
of loop compiled code wins big on: each particle reads and writes only its own slot, every field is
an `Int32Array` of its own (a structure of arrays), and the loop walks memory in order. So ptsc runs
the step four particles at a time with SIMD, in the Wasm (its `.simd.wasm` twin) and in C. Plus this
device's guest.

## Run it

```sh
npm install
npm test        # Node and headless Chromium: the same hash from JS, scalar Wasm and the SIMD twin, ~1 min
npm run dev     # the page (?route=js|wasm, ?n=N, ?simd=0 for the scalar module)
npm run particles -- wasm 100000 2000   # Node: route (js | wasm | wasm-scalar), particles, steps
npm run bench   # headless Chromium, JS vs Wasm in ABBA rounds (needs a quiet machine)
bash native/build.sh clang && PARTICLES_ROUTES=js,native npm run bench   # JS vs native C
```

`npm run hot` runs `get-ptsc.mjs`, which installs the pinned ptsc into `ptsc/` (gitignored): the Node
runner, its fetcher and `ptsc.wasm`, all from Partii's CDN and all sha256 checked. Then it compiles
`src/particles.hot.ts` into `src/hot/`: the plain JS, the Wasm, its SIMD twin and the shim.

## Numbers

Step time, one thread. Chrome's JIT runs the file as JavaScript; ptsc's Wasm (the SIMD twin) runs on
the same page; ptsc's C runs as a native binary on the same machine.

| Particles | Chrome's JIT | ptsc Wasm (SIMD) | Wasm is | ptsc native C | Native is |
|---|---|---|---|---|---|
| 65,536 | 0.300 ms | 0.065 ms | **4.6x faster** | 0.076 ms | **4.0x faster** |
| 1,000,000 | 4.73 ms | 1.10 ms | **4.3x faster** | 1.30 ms | **3.6x faster** |

These are medians of the per-round ratio. The rounds were paired, with the three routes in rotating
order, 8 rounds per job, and the same hash on every route. They held in 3 separate jobs in a row: Partii's
farm jobs 9d7ccf2a, 1e533237 and 5c70d567 on a 12-CPU Linux box, booked for the run, 2026-12-04. The
setup was headless Chromium 131 (Playwright) and clang 18 `-O3` for the baseline x86-64, and every
round passed the foreign-CPU gate. Every round was at least 2x on every route. The times are job
9d7ccf2a's medians; the ratios are what the gate judged (Wasm 4.20-4.62x, native 3.62-3.99x across the
three jobs). That run used the same
step as `src/particles.hot.ts` (a bench harness in the ptsc repo).

**Built for a newer CPU.** The native numbers above use clang's default target (baseline x86-64, SSE2), which
has no 32-bit lane multiply, so clang emulates it. Built for x86-64-v3 (AVX2: 8 lanes and a real multiply)
with `bash native/build.sh clang -march=x86-64-v3`, the same C ran 0.036 ms at 65,536 particles
(**8.4x faster** than Chrome's JIT) and 0.744 ms at 1,000,000 (**6.3x faster**), with the same hashes. That
is the median over 3 more judged jobs in a row on the same box (Intel Xeon E-2236), with the same setup
and 8/8 rounds at 2x or more in each: jobs 04b3825b, fc911e89 and 753ffe7a, 2026-12-04, at 8.28-8.45x and
6.13-6.35x. A binary built this way runs only on CPUs with AVX2 (most x86 PCs since about 2015); ship the
baseline build too, or pick at startup.

Why so much more than the crowd (16) or A* (17), which gain 1.3-1.8x: here nothing waits on memory
that the JIT doesn't also wait on, and the JIT spends its time on what compiled code drops (bounds
checks on every typed-array access, no SIMD). See TRAPS.md for what keeps a loop in this class.

| File | What |
|---|---|
| `src/particles.hot.ts` | The hot code: the step, the seed, the hash. |
| `src/world.ts` | The memory layout (four arrays above the module's `heapBase`), the box, the seed. |
| `src/load.ts` | Picks the route: particles.hot.ts as JS, or ptsc's shim with the SIMD twin where the browser runs Wasm SIMD. |
| `src/main.ts` | The page: steps and draws every frame; `?bench` prints `PARTICLES_BENCH`. |
| `bench/run.ts`, `bench/chrome.mjs` | Node and Chromium runs (`PARTICLES_ROUTES=js,native` for native). |
| `native/` | The native build: `build.sh` (ptsc's C) and a one-thread driver. |

Read [TRAPS.md](TRAPS.md).
