// What ensurePlayer does with each answer, against a small fake Partii on this machine (no network):
// only a 401 on the player's own call moves on to the device's guest, and it asks for that guest once.
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createPartii, memoryKV, type PartiiConfig } from "../src/partii";

type Reply = [status: number, body: object];
const refusal = (status: number, code: string): Reply => [status, { ok: false, error: { code, message: code, hint: "" } }];
const GUEST: Reply = [200, { ok: true, player: { id: "p_guest", display_name: "Player", providers: ["device"] }, player_token: "guest-token" }];

let me: Reply;
let guest: Reply;
let calls: string[];
const server = createServer((req, res) => {
  const path = req.url!.split("?")[0];
  calls.push(`${req.method} ${path} ${req.headers.authorization ?? "-"}`);
  const [status, body] = path === "/v1/players/me" ? me : path === "/v1/players/guest" ? guest : refusal(404, "not_found");
  res.writeHead(status, { "content-type": "application/json" }).end(JSON.stringify(body));
});
const cfg: PartiiConfig = { api: "", key: "pk_test", game: "test" };
beforeAll(async () => {
  await new Promise<void>((ok) => server.listen(0, "127.0.0.1", ok));
  cfg.api = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterAll(() => void server.close());

const TOKEN = "test.partii.token";
const DEVICE = "test.partii.device";
let store = memoryKV();
beforeEach(() => {
  calls = [];
  guest = GUEST;
  store = memoryKV();
  store.set(TOKEN, "saved-token");
  store.set(DEVICE, "device-0001");
});

const ME = "GET /v1/players/me Bearer saved-token";
const ASK_GUEST = "POST /v1/players/guest -";

describe("a saved sign-in, refused", () => {
  it("401: the sign-in ended, so this device's guest starts, once", async () => {
    me = refusal(401, "switched_player");
    const partii = createPartii(cfg, store);
    const [a, b] = await Promise.all([partii.ensurePlayer(), partii.ensurePlayer()]);
    expect([a.id, b.id]).toEqual(["p_guest", "p_guest"]);
    expect(store.get(TOKEN)).toBe("guest-token");
    expect(store.get(DEVICE)).toBe("device-0001");
    expect(calls).toEqual([ME, ASK_GUEST]);
  });

  it("401 from playersGuest too (a revoked game key): throws, asks once, deletes nothing", async () => {
    me = guest = refusal(401, "unauthorized");
    await expect(createPartii(cfg, store).ensurePlayer()).rejects.toMatchObject({ status: 401 });
    expect(store.get(TOKEN)).toBe("saved-token");
    expect(store.get(DEVICE)).toBe("device-0001");
    expect(calls).toEqual([ME, ASK_GUEST]);
  });

  it.each([
    [403, "banned"],
    [403, "not_allowed"],
    [500, "internal"],
  ])("%i %s: keeps the player and never asks for a guest", async (status, code) => {
    me = refusal(status, code);
    const partii = createPartii(cfg, store);
    await expect(partii.ensurePlayer()).rejects.toMatchObject({ status, code });
    expect(partii.token()).toBe("saved-token");
    expect(new Set(calls)).toEqual(new Set([ME]));
    // The next start, with Partii fine again: still the same player.
    me = [200, { ok: true, player: { id: "p_sam", display_name: "Sam", providers: ["email"] } }];
    expect((await createPartii(cfg, store).ensurePlayer()).id).toBe("p_sam");
  });

  it("offline: keeps the player", async () => {
    const partii = createPartii({ ...cfg, api: "http://127.0.0.1:1" }, store);
    await expect(partii.ensurePlayer()).rejects.toMatchObject({ status: 0 });
    expect(partii.token()).toBe("saved-token");
  });
});
