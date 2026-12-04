// The particles' hot module: "js" is particles.hot.ts as plain JavaScript (Chrome's JIT runs it); "wasm" is
// ptsc's compiled module through its shim (src/hot/, made by `npm run hot`): the SIMD twin
// (.plain.simd.wasm) where the engine runs Wasm SIMD, else the scalar module. Same functions, same results.
import * as plain from "./particles.hot.ts";
// @ts-ignore: ptsc's shim is generated JavaScript (npm run hot), with the same exports as particles.hot.ts
import * as shim from "./hot/particles.hot.js";
import scalarWasm from "./hot/particles.hot.plain.wasm?url";

export type Route = "js" | "wasm";
export type Hot = typeof plain;

// ptsc writes the twin when a loop vectorizes; the glob is empty when it didn't, so this builds either way.
const simdTwin = Object.values(import.meta.glob<string>("./hot/particles.hot.plain.simd.wasm", { query: "?url", import: "default", eager: true }))[0];
/** Whether this engine runs Wasm SIMD: (func (result v128) i32.const 0 i8x16.splat i8x16.popcnt), as ptsc's shim checks. */
export function simdOk(): boolean {
  try {
    return WebAssembly.validate(new Uint8Array([0, 97, 115, 109, 1, 0, 0, 0, 1, 5, 1, 96, 0, 1, 123, 3, 2, 1, 0, 10, 10, 1, 8, 0, 65, 0, 253, 15, 253, 98, 11]));
  } catch {
    return false;
  }
}

/** Where the module's own data ends: the particles go above it. */
export const heapBase = (route: Route): number => (route === "wasm" ? (shim.heapBase as number) : 1024);

/** The module for this route, attached to the world's memory. `simd` false: the scalar module even where SIMD runs. */
export async function attach(route: Route, memory: WebAssembly.Memory, simd = true): Promise<{ hot: Hot; variant: string }> {
  if (route === "js") return { hot: plain, variant: "js" };
  const twin = simd && simdTwin && simdOk();
  const module = await WebAssembly.compileStreaming(fetch(twin ? simdTwin : scalarWasm));
  shim.attach(module, memory);
  if (!shim.compiled()) throw new Error("particles.hot.js didn't attach");
  return { hot: shim as unknown as Hot, variant: twin ? "wasm-simd" : "wasm" };
}
