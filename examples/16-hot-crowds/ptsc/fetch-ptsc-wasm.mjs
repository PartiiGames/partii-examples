#!/usr/bin/env node
// copied from PartiiGames/partii@302b9fe8f platform/tsc/tools/fetch-ptsc-wasm.mjs (Partii's Hot TS compiler, ptsc, on Node with no Rust: the pinned ptsc.wasm from Partii's CDN)
// Downloads the pinned ptsc.wasm (the WASI build of platform/tsc/rs, made on the farm by
// tools/build-ptsc-wasm.sh) next to this file, for tools/ptsc.mjs. Only Node 18+ is needed.
// It checks the sha256 pinned below and refuses the file on a mismatch (nothing is kept).
//
//   node platform/tsc/tools/fetch-ptsc-wasm.mjs [--staging | --github]   exit 0: ptsc.wasm is the pinned one
//
// Default: Partii's CDN, public, no auth: https://api.partii.games/_partii/ptsc/<VERSION>/ptsc.wasm
// (platform/edge/src/ptsc.ts; --staging: api-staging.partii.games). --github: the same bytes from the
// release TAG on PartiiGames/partii-tsc, a private repo, for our own CI: it uses a GitHub token from
// GH_TOKEN or GITHUB_TOKEN, else `gh auth token`; the token goes only to api.github.com and is never
// printed. PTSC_WASM=path writes there instead.
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync, renameSync, existsSync, rmSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

// The pin: VERSION on the CDN (<semver>-<short sha of the partii commit it was built from>), the same
// bytes as the GitHub release TAG, and their sha256. edge/scripts/ptsc-upload.mjs uploads only these.
const VERSION = '0.1.0-32b9430f';
const CDN = { production: 'https://api.partii.games/_partii/ptsc/', staging: 'https://api-staging.partii.games/_partii/ptsc/' };
const REPO = 'PartiiGames/partii-tsc';
const TAG = 'ptsc-wasm-32b9430f';
const SHA256 = '5c30f04460fcc23c7a4fa9e163fb9e29826fb53413dfb1f04160d5ed8ee9f6d6';

const args = process.argv.slice(2);
const github = args.includes('--github');
const staging = args.includes('--staging');
for (const a of args) {
  if (!['--github', '--staging'].includes(a) || (github && staging)) {
    console.error('usage: fetch-ptsc-wasm.mjs [--staging | --github]');
    process.exit(2);
  }
}
const dest = process.env.PTSC_WASM || join(dirname(fileURLToPath(import.meta.url)), 'ptsc.wasm');
const sha256 = (bytes) => createHash('sha256').update(bytes).digest('hex');

if (existsSync(dest) && sha256(readFileSync(dest)) === SHA256) {
  console.error(`ptsc: ${dest} is the pinned ${VERSION} (sha256 ${SHA256.slice(0, 16)}…)`);
  process.exit(0);
}

function token() {
  if (process.env.GH_TOKEN) return process.env.GH_TOKEN;
  if (process.env.GITHUB_TOKEN) return process.env.GITHUB_TOKEN;
  try {
    return execFileSync('gh', ['auth', 'token'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim() || null;
  } catch {
    return null;
  }
}

async function fromCdn() {
  const url = `${staging ? CDN.staging : CDN.production}${VERSION}/ptsc.wasm`;
  const res = await fetch(url, { headers: { 'User-Agent': 'ptsc-fetch' } });
  if (!res.ok) throw new Error(`${url}: HTTP ${res.status}`);
  return { from: url, bytes: Buffer.from(await res.arrayBuffer()) };
}

async function fromGithub() {
  const tok = token();
  if (!tok) {
    throw new Error(`${REPO} is private: set GH_TOKEN (a token that can read it) or log in with gh auth login`);
  }
  const api = `https://api.github.com/repos/${REPO}`;
  const headers = { Authorization: `Bearer ${tok}`, 'User-Agent': 'ptsc-fetch', 'X-GitHub-Api-Version': '2022-11-28' };
  const rel = await fetch(`${api}/releases/tags/${TAG}`, { headers: { ...headers, Accept: 'application/vnd.github+json' } });
  if (!rel.ok) throw new Error(`release ${TAG} on ${REPO}: HTTP ${rel.status}`);
  const asset = (await rel.json()).assets?.find((a) => a.name === 'ptsc.wasm');
  if (!asset) throw new Error(`release ${TAG} has no ptsc.wasm`);
  // The asset URL redirects to storage on another origin; fetch drops Authorization there.
  const res = await fetch(`${api}/releases/assets/${asset.id}`, { headers: { ...headers, Accept: 'application/octet-stream' } });
  if (!res.ok) throw new Error(`ptsc.wasm of ${TAG}: HTTP ${res.status}`);
  return { from: `${REPO} release ${TAG}`, bytes: Buffer.from(await res.arrayBuffer()) };
}

let bytes, from;
try {
  ({ bytes, from } = await (github ? fromGithub() : fromCdn()));
} catch (e) {
  console.error(`ptsc: can't fetch ptsc.wasm: ${e.message}`);
  process.exit(1);
}
const got = sha256(bytes);
if (got !== SHA256) {
  console.error(`ptsc: refusing ptsc.wasm from ${from}: sha256 ${got}, pinned ${SHA256}`);
  process.exit(1);
}
const tmp = `${dest}.part`;
try {
  writeFileSync(tmp, bytes);
  renameSync(tmp, dest);
} finally {
  rmSync(tmp, { force: true });
}
console.error(`ptsc: fetched ${VERSION} from ${from} -> ${dest} (${bytes.length} bytes, sha256 ${SHA256.slice(0, 16)}…)`);
