#!/usr/bin/env node
// copied from PartiiGames/partii@302b9fe8f platform/tsc/tools/ptsc.mjs (Partii's Hot TS compiler, ptsc, on Node with no Rust: the pinned ptsc.wasm from Partii's CDN)
// ptsc on Node with no Rust toolchain: runs the wasm32-wasip1 build of platform/tsc/rs
// (tools/build-ptsc-wasm.sh) under Node's built-in WASI. Same arguments, output and exit code
// as the native ptsc:
//
//   node platform/tsc/tools/ptsc.mjs <file.hot.ts> [extra.d.ts ...] [--out DIR] [--check]
//
// The module is PTSC_WASM if set, else ptsc.wasm next to this file (tools/fetch-ptsc-wasm.mjs
// downloads the pinned one). The guest sees the host's own absolute paths: the working directory,
// the directory of each input file and the out directory are preopened at the path given (guest)
// and at its realpath (host), so a symlinked directory (macOS /tmp -> /private/tmp) works by
// either name, and PTSC_CWD tells ptsc where it runs ($PWD when it is the cwd, as native ptsc).
// ptsc on WASI treats paths as case-sensitive, so an input whose letter case differs from the
// name on disk is refused here with the name to use (macOS would otherwise open it).
import { readFileSync, existsSync, mkdirSync, realpathSync, statSync, readdirSync } from 'node:fs';
import { dirname, resolve, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

// node:wasi prints an ExperimentalWarning; keep stderr exactly ptsc's.
const emitWarning = process.emitWarning;
process.emitWarning = (w, ...rest) => {
  if (String(w?.message ?? w).includes('WASI')) return;
  return emitWarning.call(process, w, ...rest);
};
const { WASI } = await import('node:wasi');

const args = process.argv.slice(2);
const wasmPath = process.env.PTSC_WASM || join(dirname(fileURLToPath(import.meta.url)), 'ptsc.wasm');
if (!existsSync(wasmPath)) {
  console.error(`ptsc: no ${wasmPath}; build it with platform/tsc/tools/build-ptsc-wasm.sh (on the farm) or set PTSC_WASM`);
  process.exit(2);
}

// $PWD when it names the cwd (keeps a symlinked path, as Go's os.Getwd and native ptsc do).
const realCwd = process.cwd();
const pwd = process.env.PWD;
const sameFile = (a, b) => {
  try { const x = statSync(a), y = statSync(b); return x.dev === y.dev && x.ino === y.ino; } catch { return false; }
};
const cwd = pwd && pwd.startsWith('/') && sameFile(pwd, realCwd) ? pwd : realCwd;
const check = args.includes('--check');
let outDir = 'dist';
const inputs = [];
for (let i = 0; i < args.length; i++) {
  if (args[i] === '--out') outDir = args[++i] ?? outDir;
  else if (!args[i].startsWith('--')) inputs.push(args[i]);
}
const outArg = outDir;
outDir = resolve(cwd, outDir);
// A preopen must exist. Writing: make the out dir (ptsc would). Checking: write nothing, so
// open its nearest existing ancestor and let ptsc find the files missing.
if (!check) mkdirSync(outDir, { recursive: true });
let outOpen = outDir;
while (!existsSync(outOpen) && dirname(outOpen) !== outOpen) outOpen = dirname(outOpen);

// The path as it is on disk when some part of `path` differs from its name there only in letter
// case (else null): [the first such part, its name on disk, the whole path on disk].
function caseMismatch(path) {
  let dir = '/', first = null;
  for (const part of path.split('/').filter(Boolean)) {
    let names;
    let name = part;
    // A directory we may not list (a farm job's /var/lib/...) is taken as written.
    try { names = readdirSync(dir); } catch { names = [part]; }
    if (!names.includes(part)) {
      name = names.find((n) => n.toLowerCase() === part.toLowerCase());
      if (!name) return null;
      first ??= [part, name];
    }
    dir = join(dir, name);
  }
  return first && [...first, dir];
}
for (const f of inputs) {
  const bad = caseMismatch(resolve(cwd, f));
  if (bad) {
    console.error(`ptsc: ${f}: no such file: "${bad[0]}" is "${bad[1]}" on disk (ptsc paths are case-sensitive); use ${relative(cwd, bad[2])}`);
    process.exit(2);
  }
}

const preopens = {};
for (const dir of [cwd, outOpen, ...inputs.map((f) => dirname(resolve(cwd, f)))]) {
  if (!existsSync(dir)) continue;
  const real = realpathSync(dir);
  preopens[dir] = real;
  preopens[real] = real;
}
// ptsc joins PTSC_CWD and a relative argument as written, so `../hot/x.hot.ts` from rs/ reaches the guest as
// `<cwd>/../hot/x.hot.ts`. WASI matches that against the preopens by its longest prefix (<cwd>) and refuses the `..`
// that leaves it, so each argument's directory with a `..` in it is preopened under that unnormalized name too.
for (const [p, isDir] of [...inputs.map((f) => [f, false]), [outArg, true]]) {
  const lexical = p.startsWith('/') ? p : `${cwd}/${p}`;
  if (!lexical.split('/').includes('..')) continue;
  const dir = isDir ? lexical.replace(/\/+$/, '') : lexical.slice(0, lexical.lastIndexOf('/'));
  const at = isDir ? outDir : resolve(dir); // (an out dir that isn't there (--check): no alias; ptsc finds the files missing)
  if (existsSync(at)) preopens[dir] = realpathSync(at);
}

const wasi = new WASI({
  version: 'preview1',
  args: ['ptsc', ...args],
  env: { PTSC_CWD: cwd },
  preopens,
  returnOnExit: true,
});
const module = await WebAssembly.compile(readFileSync(wasmPath));
// wasiImport, not getImportObject(): the latter is Node 20+, and this runs on Node 18 too.
const instance = await WebAssembly.instantiate(module, { wasi_snapshot_preview1: wasi.wasiImport });
process.exitCode = wasi.start(instance);
