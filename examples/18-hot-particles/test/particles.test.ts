// The particles are exact and run compiled: particles.hot.ts as plain JavaScript, as ptsc's scalar Wasm and
// as its SIMD twin give the same hash in Node and in headless Chromium, the hash every copy of this example
// gets; the twin really is SIMD; and this device signs in to Partii staging as a guest.
// Run: npm test (pretest fetches the pinned ptsc and compiles src/particles.hot.ts into src/hot/).
// Hard caps: 60 s per Node run, 120 s per page, 10 min in all.
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { chromium } from "playwright";
import { describe, expect, it } from "vitest";
// @ts-ignore: plain JS helper
import { serve } from "../bench/serve.mjs";
import { createPartii, envConfig, memoryKV } from "../src/partii";

// 20,000 particles, 500 steps, seed 20261204.
const HASH = "0def2d0d";
const run = (route: string) =>
  JSON.parse(
    execFileSync(process.execPath, ["--experimental-strip-types", "--no-warnings", "bench/run.ts", route, "20000", "500"], { encoding: "utf8", timeout: 60_000 })
      .split("\n")
      .find((l) => l.startsWith("PARTICLES "))!
      .slice(10),
  );

describe("particles in Hot TS", () => {
  it("ptsc compiled it: real Wasm, and a SIMD twin with the vectorized step", () => {
    const m = JSON.parse(readFileSync("src/hot/particles.hot.json", "utf8"));
    expect(m.exports.map((e: { name: string }) => e.name)).toEqual(expect.arrayContaining(["step", "seed", "hash"]));
    expect(WebAssembly.validate(readFileSync("src/hot/particles.hot.plain.wasm"))).toBe(true);
    const twin = readFileSync("src/hot/particles.hot.plain.simd.wasm");
    expect(WebAssembly.validate(twin)).toBe(true);
    expect(twin.length).toBeGreaterThan(readFileSync("src/hot/particles.hot.plain.wasm").length); // the step's i32x4 body (Wasm lever 7)
  });

  it("Node: plain JS, scalar Wasm and the SIMD twin all give the same hash", { timeout: 200_000 }, () => {
    for (const route of ["js", "wasm-scalar", "wasm"]) expect(run(route).hash, route).toBe(HASH);
  });

  it("headless Chromium: the page gives the same hash on every route", { timeout: 600_000 }, async () => {
    execFileSync("npx", ["vite", "build", "--mode", "staging", "--logLevel", "error"], { stdio: "inherit" });
    const srv = await serve(0);
    const browser = await chromium.launch({ headless: true });
    try {
      for (const [route, simd, want] of [["js", "1", "js"], ["wasm", "0", "wasm"], ["wasm", "1", "wasm-simd"]]) {
        const page = await browser.newPage();
        const line = new Promise<{ hash: string; variant: string }>((ok, no) => {
          page.on("console", (m) => m.text().startsWith("PARTICLES_BENCH ") && ok(JSON.parse(m.text().slice(16))));
          page.on("pageerror", no);
          setTimeout(() => no(new Error(`${route}: no PARTICLES_BENCH in 120 s`)), 120_000);
        });
        await page.goto(`http://127.0.0.1:${srv.address().port}/?bench&route=${route}&simd=${simd}&n=20000&steps=500`);
        const r = await line;
        expect(r.variant).toBe(want);
        expect(r.hash, want).toBe(HASH);
        await page.close();
      }
    } finally {
      await browser.close();
      srv.close();
    }
  });

  it("signs in to Partii staging as a guest", async () => {
    const cfg = envConfig();
    expect(cfg.api).toMatch(/staging/);
    expect((await createPartii(cfg, memoryKV()).ensurePlayer("Particles test")).guest).toBe(true);
  });
});
