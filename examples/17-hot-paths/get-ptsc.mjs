#!/usr/bin/env node
// Installs ptsc, Partii's Hot TS compiler, into ./ptsc/ (like `npm install`, not a copy you edit):
// the Node runner (ptsc.mjs) and its fetcher (fetch-ptsc-wasm.mjs) for one pinned version, from
// Partii's CDN, each checked against the sha256 below; then the fetcher downloads that version's
// ptsc.wasm and checks it. ptsc/ is gitignored. Needs only Node: no Rust, no npm package.
//
//   node get-ptsc.mjs            fetch what's missing (npm run hot runs this first)
//   node get-ptsc.mjs --update   fetch the scripts again
//
// A release's files never change, so a new ptsc is a new VERSION here with the new hashes
// (https://api.partii.games/_partii/ptsc/<VERSION>/ptsc.wasm.sha256 has the module's).
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const VERSION = "0.1.0-6ee2f344";
const FILES = {
  "ptsc.mjs": "38a4176b5f0d4db154216f36e7ca334a85d2bb43ade5b48614f689f35c9c9294",
  "fetch-ptsc-wasm.mjs": "00f14ec7097d123d1697992fd593ba80b76a9478316473f7d15e9ae8e64c5e90",
};
const CDN = `https://api.partii.games/_partii/ptsc/${VERSION}/`;
const dir = join(dirname(fileURLToPath(import.meta.url)), "ptsc");
const update = process.argv[2] === "--update";
const sha = (b) => createHash("sha256").update(b).digest("hex");

mkdirSync(dir, { recursive: true });
for (const [name, want] of Object.entries(FILES)) {
  const path = join(dir, name);
  if (!update && existsSync(path) && sha(readFileSync(path)) === want) continue;
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), 20_000);
  let body;
  try {
    const res = await fetch(CDN + name, { signal: ctl.signal });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    body = Buffer.from(await res.arrayBuffer());
  } catch (e) {
    console.error(`get-ptsc: ${CDN + name}: ${e.message}`);
    process.exit(1);
  } finally {
    clearTimeout(timer);
  }
  if (sha(body) !== want) {
    console.error(`get-ptsc: ${name} has sha256 ${sha(body)}, the pin is ${want}`);
    process.exit(1);
  }
  writeFileSync(path, body);
  console.error(`get-ptsc: ptsc/${name} (${VERSION})`);
}
execFileSync(process.execPath, [join(dir, "fetch-ptsc-wasm.mjs")], { stdio: "inherit" });
