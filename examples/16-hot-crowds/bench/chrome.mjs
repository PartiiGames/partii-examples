// The crowd in headless Chromium (Playwright's build): plain JS (Chrome's JIT) against ptsc's Wasm on
// the same page, paired rounds in ABBA order. Needs a build (npm run bench builds first).
//   node bench/chrome.mjs [rounds=8] [threads=1,6] [agents=20000] [steps=600] [w=256] [h=256]
// Timing rule: the 1-minute load average must be at most 1 at the start (else exit 3, nothing run);
// it is printed again at the end. Prints CROWD_BENCH lines, then one CROWD_TABLE {json} line.
import { loadavg, cpus } from "node:os";
import { chromium } from "playwright";
import { serve } from "./serve.mjs";

const [R = "8", TH = "1,6", N = "20000", S = "600", WW = "256", HH = "256"] = process.argv.slice(2);
const rounds = Number(R), threadList = TH.split(",").map(Number);
const load0 = loadavg()[0];
console.log(`LOAD start ${load0.toFixed(2)} (1-min), ${cpus().length} CPUs`);
if (load0 > 1 && process.env.CROWD_GATE !== "off") {
  console.log("CROWD_TABLE " + JSON.stringify({ abort: `load ${load0.toFixed(2)} > 1 at the start` }));
  process.exit(3);
}
const srv = await serve(0);
const base = `http://127.0.0.1:${srv.address().port}/`;
const browser = await chromium.launch({ headless: true });
async function once(route, threads) {
  const page = await browser.newPage();
  const line = new Promise((ok, no) => {
    page.on("console", (m) => m.text().startsWith("CROWD_BENCH ") && ok(JSON.parse(m.text().slice(12))));
    page.on("pageerror", (e) => no(e));
    setTimeout(() => no(new Error("no CROWD_BENCH in 180 s")), 180_000);
  });
  await page.goto(`${base}?bench&route=${route}&threads=${threads}&agents=${N}&steps=${S}&w=${WW}&h=${HH}`);
  const r = await line;
  await page.close();
  console.log("CROWD_BENCH " + JSON.stringify(r));
  return r;
}
const res = {};
for (let k = 1; k <= rounds; k++) {
  for (const t of threadList) {
    const order = k % 2 === 1 ? ["js", "wasm"] : ["wasm", "js"];
    for (const route of order) ((res[t] ??= { js: [], wasm: [] })[route]).push(await once(route, t));
  }
}
await browser.close();
srv.close();
const med = (a) => { const s = [...a].sort((x, y) => x - y), n = s.length; return n % 2 ? s[n >> 1] : (s[n / 2 - 1] + s[n / 2]) / 2; };
const table = { agents: Number(N), W: Number(WW), H: Number(HH), steps: Number(S), rounds, ua: res[threadList[0]].js[0].ua, rows: [] };
let exact = true;
for (const t of threadList) {
  const js = res[t].js.map((r) => r.p50), wasm = res[t].wasm.map((r) => r.p50);
  const hashes = new Set([...res[t].js, ...res[t].wasm].map((r) => r.hash));
  if (hashes.size !== 1) exact = false;
  table.rows.push({ threads: t, jsMs: med(js), wasmMs: med(wasm), speedup: +(med(js) / med(wasm)).toFixed(2), wasmWins: js.filter((x, i) => wasm[i] < x).length + "/" + js.length, hash: [...hashes].join(",") });
}
table.exact = exact;
table.loadStart = +load0.toFixed(2);
table.loadEnd = +loadavg()[0].toFixed(2);
console.log(`LOAD end ${table.loadEnd}`);
console.log("CROWD_TABLE " + JSON.stringify(table));
process.exit(exact ? 0 : 1);
