// The particles in headless Chromium (Playwright's build): Chrome's JIT on plain JS against ptsc's Wasm (its
// SIMD twin) on the same page, or against native C (PARTICLES_ROUTES=js,native: native/out/particles-native,
// bash native/build.sh first). Paired rounds, ABBA order; the judged number is each round's ratio.
//   node bench/chrome.mjs [rounds=8] [n=100000] [steps=2000]     (npm run bench builds first)
// Timing rule: the 1-minute load average must be at most 1 at the start (else exit 3, nothing run); it is
// printed again at the end. Prints PARTICLES_BENCH lines, then one PARTICLES_TABLE {json} line.
import { execFileSync } from "node:child_process";
import { cpus, loadavg } from "node:os";
import { chromium } from "playwright";
import { serve } from "./serve.mjs";

const [R = "8", N = "100000", S = "2000"] = process.argv.slice(2);
const rounds = Number(R);
const load0 = loadavg()[0];
console.log(`LOAD start ${load0.toFixed(2)} (1-min), ${cpus().length} CPUs`);
if (load0 > 1 && process.env.PARTICLES_GATE !== "off") {
  console.log("PARTICLES_TABLE " + JSON.stringify({ abort: `load ${load0.toFixed(2)} > 1 at the start` }));
  process.exit(3);
}
const [RA, RB] = (process.env.PARTICLES_ROUTES ?? "js,wasm").split(",");
const srv = await serve(Number(process.env.PARTICLES_PORT ?? 0));
const base = `http://127.0.0.1:${srv.address().port}/`;
const browser = await chromium.launch({ headless: true });
async function once(route) {
  if (route === "native") {
    const out = execFileSync("native/out/particles-native", [N, S], { encoding: "utf8", timeout: 120_000 });
    return JSON.parse(out.split("\n").find((l) => l.startsWith("PARTICLES ")).slice(10));
  }
  const page = await browser.newPage();
  const line = new Promise((ok, no) => {
    page.on("console", (m) => m.text().startsWith("PARTICLES_BENCH ") && ok(JSON.parse(m.text().slice(16))));
    page.on("pageerror", no);
    setTimeout(() => no(new Error("no PARTICLES_BENCH in 120 s")), 120_000);
  });
  await page.goto(`${base}?bench&route=${route}&n=${N}&steps=${S}`);
  try {
    return await line;
  } finally {
    await page.close();
  }
}
const res = { [RA]: [], [RB]: [] };
for (let k = 1; k <= rounds; k++) {
  for (const route of k % 2 ? [RA, RB] : [RB, RA]) {
    const r = await once(route);
    console.log("PARTICLES_BENCH " + JSON.stringify(r));
    res[route].push(r);
  }
}
await browser.close();
srv.close();
const med = (a) => { const s = [...a].sort((x, y) => x - y), n = s.length; return n % 2 ? s[n >> 1] : (s[n / 2 - 1] + s[n / 2]) / 2; };
const ratios = res[RA].map((a, i) => a.p50 / res[RB][i].p50);
const hashes = new Set([...res[RA], ...res[RB]].map((r) => r.hash));
const table = { n: Number(N), steps: Number(S), rounds, routes: [RA, RB], variant: res[RB][0].variant, [RA + "Ms"]: med(res[RA].map((r) => r.p50)), [RB + "Ms"]: med(res[RB].map((r) => r.p50)),
  medianRatio: +med(ratios).toFixed(2), roundsAt2x: `${ratios.filter((x) => x >= 2).length}/${rounds}`, exact: hashes.size === 1, hash: [...hashes].join(","), loadStart: +load0.toFixed(2), loadEnd: +loadavg()[0].toFixed(2) };
console.log(`LOAD end ${table.loadEnd}`);
console.log("PARTICLES_TABLE " + JSON.stringify(table));
process.exit(table.exact ? 0 : 1);
