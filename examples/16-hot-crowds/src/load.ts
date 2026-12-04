// The crowd's hot module on this thread (page or worker): "js" is crowd.hot.ts as plain JavaScript
// (what the dev loop and Chrome's JIT run); "wasm" is ptsc's compiled module through its shim
// (src/hot/, made by `npm run hot`). Both have the same functions and give the same results.
import * as plain from "./crowd.hot.ts";
// @ts-ignore: ptsc's shim is generated JavaScript (npm run hot), with the same exports as crowd.hot.ts
import * as shim from "./hot/crowd.hot.js";
import sharedWasm from "./hot/crowd.hot.shared.wasm?url";
import type { Hot } from "./world.ts";
// ptsc also writes a SIMD twin (.shared.simd.wasm: same exports, same results) when a loop vectorizes.
// The glob is empty when it didn't (or with a ptsc that never writes one), so this builds either way.
const simdTwin = Object.values(
  import.meta.glob<string>("./hot/crowd.hot.shared.simd.wasm", { query: "?url", import: "default", eager: true }),
)[0];
/** Whether this engine runs Wasm SIMD: (func (result v128) i32.const 0 i8x16.splat i8x16.popcnt), as ptsc's shim checks. */
function simdOk(): boolean {
  try {
    return WebAssembly.validate(new Uint8Array([0, 97, 115, 109, 1, 0, 0, 0, 1, 5, 1, 96, 0, 1, 123, 3, 2, 1, 0, 10, 10, 1, 8, 0, 65, 0, 253, 15, 253, 98, 11]));
  } catch {
    return false;
  }
}

export type Route = "js" | "wasm";

/** Where the module's own data ends: the game's arrays go above it. */
export const heapBase = (route: Route): number => (route === "wasm" ? (shim.heapBase as number) : 1024);

/** Compile the shared-memory build once (the leader), to post to the helpers: the SIMD twin where it exists and runs. */
export async function compile(): Promise<WebAssembly.Module> {
  return WebAssembly.compileStreaming(fetch(simdTwin && simdOk() ? simdTwin : sharedWasm));
}

/** This thread's module: the plain JS, or the compiled one attached to the game's Memory. */
export function attach(route: Route, memory: WebAssembly.Memory, module?: WebAssembly.Module): Hot {
  if (route === "js") return plain;
  if (!module) throw new Error("the wasm route needs the compiled module");
  shim.attach(module, memory);
  if (!shim.compiled()) throw new Error("crowd.hot.js didn't attach");
  return shim as unknown as Hot;
}
