import { createPartii, errorMessage } from "./partii";
import { createSaves, mergeObjects } from "./saves";

const partii = createPartii();
const saves = createSaves<Record<string, unknown>>(partii, "progress", mergeObjects);
const out = document.querySelector<HTMLElement>("#out")!;
let coins = 0;
const show = (note: string) => (out.textContent = `coins: ${coins} (${note})`);
// Offline, or Partii said no: the game plays on, and the next save that works has all the coins.
const notSaved = (err: unknown) => show(`not saved: ${errorMessage(err)}`);

saves.load().then((s) => {
  coins = Number(s.data?.coins ?? 0);
  show(`rev ${s.rev}`);
}, notSaved);
document.querySelector("#add")!.addEventListener("click", () => {
  coins++;
  show("saving");
  saves.save({ coins }).then((s) => show(`rev ${s.rev}`), notSaved);
});
