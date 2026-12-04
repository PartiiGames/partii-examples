// The crowd's hot module on this thread (page or worker): "js" is crowd.hot.ts as plain JavaScript
// (what the dev loop and Chrome's JIT run); "wasm" is ptsc's compiled module through its shim
// (src/hot/, made by `npm run hot`). Both have the same functions and give the same results.
import * as plain from "./crowd.hot.ts";
// @ts-ignore: ptsc's shim is generated JavaScript (npm run hot), with the same exports as crowd.hot.ts
import * as shim from "./hot/crowd.hot.js";
import sharedWasm from "./hot/crowd.hot.shared.wasm?url";
import type { Hot } from "./world.ts";

export type Route = "js" | "wasm";

/** Where the module's own data ends: the game's arrays go above it. */
export const heapBase = (route: Route): number => (route === "wasm" ? (shim.heapBase as number) : 1024);

/** Compile the shared-memory build once (the leader), to post to the helpers. */
export async function compile(): Promise<WebAssembly.Module> {
  return WebAssembly.compileStreaming(fetch(sharedWasm));
}

/** This thread's module: the plain JS, or the compiled one attached to the game's Memory. */
export function attach(route: Route, memory: WebAssembly.Memory, module?: WebAssembly.Module): Hot {
  if (route === "js") return plain;
  if (!module) throw new Error("the wasm route needs the compiled module");
  shim.attach(module, memory);
  if (!shim.compiled()) throw new Error("crowd.hot.js didn't attach");
  return shim as unknown as Hot;
}
