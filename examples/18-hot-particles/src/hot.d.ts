// copied from PartiiGames/partii@302b9fe8f platform/tsc/hot/hot.d.ts
// Partii Hot TS numeric types. In dev they are plain `number` (the browser runs the file as JS);
// on export ptsc lowers them to machine types (C: int32_t/uint32_t/double, Wasm: i32/u32/f64).
declare type i32 = number;
declare type u32 = number;
declare type f64 = number;
declare type f32 = number;
declare type bool = boolean;
