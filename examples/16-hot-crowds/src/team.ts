// A team of threads stepping one crowd: the leader (thread 0) runs the loop and does its own share;
// helpers (threads 1..T-1, in workers) wait on a control word and do theirs. Each step has up to
// three phases: FLOW (one exit per thread, every REFLOW steps, after the leader flips the gates),
// BIN (the leader alone) and STEP (a range of agents per thread). The leader must be allowed to
// block (Atomics.wait): Node's main thread or a worker, never a page's main thread.
import { binFor, flowShare, hashAt, stepShare, type Hot, type Layout, type Views } from "./world.ts";

// Control words (Int32Array ctl).
const GEN = 0; // bumped by the leader to start a phase
const CMD = 1; // the phase: FLOW, STEP or QUIT
const ARG = 2; // the step number
const DONE = 3; // helpers that finished this phase
const FLOW = 1, STEP = 2, QUIT = 3;

/** A helper thread: runs phases until QUIT. */
export function helperLoop(hot: Hot, L: Layout, V: Views, index: number, threads: number): void {
  const ctl = V.ctl;
  // The team starts at generation 0. Reading GEN here instead could miss the first phase, when the
  // leader starts it between this helper saying ready and getting here.
  let seen = 0;
  for (;;) {
    Atomics.wait(ctl, GEN, seen);
    seen = Atomics.load(ctl, GEN);
    const cmd = Atomics.load(ctl, CMD), step = Atomics.load(ctl, ARG);
    if (cmd === QUIT) return;
    if (cmd === FLOW) flowShare(hot, L, V, index, threads);
    else stepShare(hot, L, V, step, index, threads);
    Atomics.add(ctl, DONE, 1);
    Atomics.notify(ctl, DONE);
  }
}

function phase(hot: Hot, L: Layout, V: Views, threads: number, cmd: number, step: number): void {
  const ctl = V.ctl;
  if (threads > 1) {
    Atomics.store(ctl, DONE, 0);
    Atomics.store(ctl, CMD, cmd);
    Atomics.store(ctl, ARG, step);
    Atomics.add(ctl, GEN, 1);
    Atomics.notify(ctl, GEN);
  }
  if (cmd === FLOW) flowShare(hot, L, V, 0, threads);
  else stepShare(hot, L, V, step, 0, threads);
  if (threads > 1) for (let d = Atomics.load(ctl, DONE); d < threads - 1; d = Atomics.load(ctl, DONE)) Atomics.wait(ctl, DONE, d);
}

/** The leader: steps from..to (exclusive) and returns the time of each step in ms. */
export function run(hot: Hot, L: Layout, V: Views, threads: number, from: number, to: number, now: () => number): number[] {
  const ms: number[] = [];
  for (let s = from; s < to; s++) {
    const t0 = now();
    if (s % hot.REFLOW === 0) {
      if (s > 0) hot.flipGates(V.map, L.size.W * L.size.H);
      phase(hot, L, V, threads, FLOW, s);
    }
    binFor(hot, L, V, s);
    phase(hot, L, V, threads, STEP, s);
    ms.push(now() - t0);
  }
  return ms;
}

/** Ends the helpers. */
export function quit(V: Views): void {
  Atomics.store(V.ctl, CMD, QUIT);
  Atomics.add(V.ctl, GEN, 1);
  Atomics.notify(V.ctl, GEN);
}

export { hashAt };
