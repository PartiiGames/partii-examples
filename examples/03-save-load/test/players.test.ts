// Whose progress is it? With a stand-in for Partii's saves (no network): what one player earned is never
// written to another's save, except a guest's into the account its sign-in merged it into.
import { PartiiError } from "@partii/sdk";
import { beforeEach, describe, expect, it } from "vitest";
import { createPartii, memoryKV, type Partii } from "../src/partii";
import { createSaves, mergeObjects } from "../src/saves";

type Saved = { data: Record<string, unknown>; rev: number };
let cloud: Map<string, Saved>;
let partii: Partii;
const signInAs = (id: string) => partii.setPlayer({ id, display_name: id, guest: false, providers: ["email"] });

beforeEach(() => {
  cloud = new Map();
  partii = createPartii({ api: "http://127.0.0.1:1", key: "pk_test", game: "test" }, memoryKV());
  const me = () => partii.player()!.id;
  Object.assign(partii.api, {
    async savesGet() {
      const save = cloud.get(me());
      if (!save) throw new PartiiError("not_found", "no save", "", 404, null);
      return { save };
    },
    async savesPut(_game: string, _slot: string, body: { data: Saved["data"]; base_rev: number }) {
      const theirs = cloud.get(me()) ?? null;
      if ((theirs?.rev ?? 0) !== body.base_rev) throw new PartiiError("conflict", "conflict", "", 409, { theirs });
      const save = { data: body.data, rev: body.base_rev + 1 };
      cloud.set(me(), save);
      return { save };
    },
  });
  signInAs("p_guest");
});

describe("one player's progress", () => {
  it("is not written to the next player's save, until theirs is loaded", async () => {
    const saves = createSaves(partii, "progress", mergeObjects);
    await saves.load();
    await saves.save({ coins: 10 });
    signInAs("p_other"); // a sign-out's new guest, or someone else's account
    await expect(saves.save({ coins: 11 })).rejects.toThrow(/another player/);
    expect(cloud.has("p_other")).toBe(false);
    expect((await saves.load()).data).toBeNull();
    await saves.save({ coins: 1 });
    expect(cloud.get("p_other")!.data).toEqual({ coins: 1 });
    expect(cloud.get("p_guest")!.data).toEqual({ coins: 10 });
  });

  it("stops when the player changes in the middle of a save", async () => {
    const saves = createSaves<Record<string, unknown>>(partii, "progress", (mine, theirs) => {
      signInAs("p_other");
      return mergeObjects(mine, theirs);
    });
    await saves.load();
    cloud.set("p_guest", { data: { coins: 5 }, rev: 1 }); // another device wrote first: a conflict
    await expect(saves.save({ coins: 7 })).rejects.toThrow(/another player/);
    expect(cloud.has("p_other")).toBe(false);
  });

  it("goes along when the guest merged into the account (merged: true): both are kept", async () => {
    const saves = createSaves(partii, "progress", mergeObjects);
    await saves.load();
    await saves.save({ coins: 10 });
    cloud.set("p_account", { data: { coins: 3, hat: "red" }, rev: 4 });
    signInAs("p_account");
    saves.carryOver();
    expect(await saves.save({ coins: 12 })).toEqual({ data: { coins: 12, hat: "red" }, rev: 5 });
  });
});
