// Loads the paths' hot module on this thread: "js" is paths.hot.ts itself (the plain JavaScript,
// what the dev loop and Chrome's JIT run), "wasm" is ptsc's compiled module through its shim
// (hot/paths.hot.js, made by `npm run hot`).
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import type { Hot } from "../src/world.ts";

const HOT = fileURLToPath(new URL("../src/hot/", import.meta.url));

/** The module's heapBase without loading it (the manifest). */
export function heapBase(route: string): number {
  return route === "wasm" ? JSON.parse(readFileSync(HOT + "paths.hot.json", "utf8")).heapBase : 1024;
}

export async function load(route: string, memory: WebAssembly.Memory, module?: WebAssembly.Module): Promise<{ hot: Hot; module?: WebAssembly.Module }> {
  if (route === "js") return { hot: (await import("../src/paths.hot.ts")) as Hot };
  const shim = await import(HOT + "paths.hot.js");
  const shared = memory.buffer instanceof SharedArrayBuffer;
  if (!module) module = new WebAssembly.Module(readFileSync(HOT + `paths.hot.${shared ? "shared" : "plain"}.wasm`));
  shim.attach(module, memory);
  if (!shim.compiled()) throw new Error("paths.hot.js didn't attach");
  return { hot: shim as Hot, module };
}
