// The paths are exact and run compiled: paths.hot.ts as plain JavaScript and as ptsc's Wasm give the same
// hash at 1 and 3 threads in Node and in headless Chromium, the hash every copy of this example gets;
// the compiled build is really Wasm; and this device signs in to Partii staging as a guest.
// Run: npm test (pretest fetches the pinned ptsc and compiles src/paths.hot.ts into src/hot/).
// Hard caps: 60 s per Node run, 180 s per page, 10 min in all.
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { chromium } from "playwright";
import { describe, expect, it } from "vitest";
// @ts-ignore: plain JS helper
import { serve } from "../bench/serve.mjs";
import { createPartii, envConfig, memoryKV } from "../src/partii";

// 64 queries a frame on 128 x 128, 60 frames (the doors flip once), seed 20261204.
const HASH = "00000000"; // TODO golden
const run = (route: string, threads: number) =>
  JSON.parse(
    execFileSync(process.execPath, ["--experimental-strip-types", "--no-warnings", "bench/run.ts", route, String(threads), "64", "60", "128", "128"], { encoding: "utf8", timeout: 60_000 })
      .split("\n")
      .find((l) => l.startsWith("PATHS "))!
      .slice(6),
  );

describe("pathfinding in Hot TS", () => {
  it("ptsc compiled it: the manifest lists the exports and the module is real Wasm", () => {
    const m = JSON.parse(readFileSync("src/hot/paths.hot.json", "utf8"));
    expect(m.exports.map((e: { name: string }) => e.name)).toEqual(expect.arrayContaining(["aStar", "answer", "genQueries", "hashAnswers"]));
    expect(WebAssembly.validate(readFileSync("src/hot/paths.hot.shared.wasm"))).toBe(true);
  });

  it("Node: plain JS and Wasm, 1 and 3 threads, all give the same hash", { timeout: 300_000 }, () => {
    for (const [route, t] of [["js", 1], ["wasm", 1], ["js", 3], ["wasm", 3]] as const) expect(run(route, t).hash, `${route} ${t}`).toBe(HASH);
  });

  it("headless Chromium: the page gives the same hash on both routes, threaded", { timeout: 600_000 }, async () => {
    execFileSync("npx", ["vite", "build", "--mode", "staging", "--logLevel", "error"], { stdio: "inherit" });
    const srv = await serve(0);
    const browser = await chromium.launch({ headless: true });
    try {
      for (const route of ["js", "wasm"]) {
        const page = await browser.newPage();
        const line = new Promise<{ hash: string; threads: number }>((ok, no) => {
          page.on("console", (m) => m.text().startsWith("PATHS_BENCH ") && ok(JSON.parse(m.text().slice(12))));
          page.on("pageerror", no);
          setTimeout(() => no(new Error(`${route}: no PATHS_BENCH in 180 s`)), 180_000);
        });
        await page.goto(`http://127.0.0.1:${srv.address().port}/?bench&route=${route}&threads=3&queries=64&steps=60&w=128&h=128`);
        const r = await line;
        expect(r.threads).toBe(3);
        expect(r.hash, route).toBe(HASH);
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
    expect((await createPartii(cfg, memoryKV()).ensurePlayer("Paths test")).guest).toBe(true);
  });
});
