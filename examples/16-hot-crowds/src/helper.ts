// A helper thread: attaches the module posted by the leader to the game's Memory, makes its own
// views, says ready, then steps its share until the leader says quit (src/team.ts).
import { attach } from "./load.ts";
import { helperLoop } from "./team.ts";
import { views } from "./world.ts";

onmessage = (ev) => {
  const { route, L, memory, module, index, threads } = ev.data;
  const hot = attach(route, memory, module);
  const V = views(L, memory);
  postMessage("ready");
  helperLoop(hot, L, V, index, threads);
};
