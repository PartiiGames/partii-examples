// A helper thread of the team (src/team.ts): loads the module on its own thread, makes its views,
// then steps its share until the leader says quit.
import { workerData, parentPort } from "node:worker_threads";
import { helperLoop } from "../src/team.ts";
import { views } from "../src/world.ts";
import { load } from "./load.ts";

const { route, L, memory, module, index, threads } = workerData;
const { hot } = await load(route, memory, module);
parentPort!.postMessage("ready");
helperLoop(hot, L, views(L, memory), index, threads);
