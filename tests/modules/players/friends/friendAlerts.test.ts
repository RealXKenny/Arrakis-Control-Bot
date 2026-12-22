import { describe, expect, it, vi } from "vitest";

import type { FriendAlert, FriendStorage } from "../../../../src/infrastructure/database/friends/FriendRepository.js";
import { addedText, hiddenText, listText, onlineText } from "../../../../src/modules/players/friends/friendActions.js";
import {
  ALERT_COOLDOWN_MINUTES,
  FriendDirectory,
  MAX_FOLLOWS,
  createFriendAlertTick,
  findPlayer,
  friendAlertMessage,
  friendChoices,
  friendsDmOff,
  newlyOnline,
  readOnlineKeys,
  toFriendPlayers,
} from "../../../../src/modules/players/friends/friendAlerts.js";

const rows = [
  { player_pawn_id: 101, controller_id: "9001", character_name: "Chani" },
  { actor_id: "102", character_name: "Stilgar" },
  { player_pawn_id: 103, character_name: "chani" },
  { funcom_id: "acct", character_name: "Nameless" },
  { player_pawn_id: 101, character_name: "Chani duplicate row" },
];

describe("friend directory (#67)", () => {
  it("keys characters like the live player list and keeps every id for hiding", () => {
    const players = toFriendPlayers(rows);
    expect(players.map((player) => player.key)).toEqual(["id:101", "id:103", "name:acct|Nameless", "id:102"]);
    expect(players[0]).toEqual({ key: "id:101", name: "Chani", ids: ["101", "9001"] });
    expect(players.find((player) => player.key.startsWith("name:"))?.ids).toEqual([]);
  });

  it("suggests names containing the text, those starting with it first, at most 25", () => {
    const players = toFriendPlayers(rows);
    expect(friendChoices(players, "il")).toEqual([{ name: "Stilgar", value: "id:102" }]);
    expect(friendChoices(players, "am").map((choice) => choice.name)).toEqual(["Nameless"]);
    expect(friendChoices(players, "an").map((choice) => choice.name)).toEqual(["Chani", "chani"]);
    const many = toFriendPlayers(Array.from({ length: 40 }, (_, index) => ({ player_pawn_id: index + 1, character_name: `P${index}` })));
    expect(friendChoices(many, "")).toHaveLength(25);
  });

  it("finds a picked key, or a typed name only when exactly one character has it", () => {
    const players = toFriendPlayers(rows);
    expect(findPlayer(players, "id:102")).toMatchObject({ kind: "found", player: { name: "Stilgar" } });
    expect(findPlayer(players, "STILGAR")).toMatchObject({ kind: "found", player: { key: "id:102" } });
    expect(findPlayer(players, "Chani")).toEqual({ kind: "ambiguous", count: 2 });
    expect(findPlayer(players, "Jessica")).toEqual({ kind: "missing" });
  });

  it("reads online keys with the Offline-row rule and caches the full directory", async () => {
    const call = vi.fn((_method: string, _path: string, options: { query: { status: string } }) => Promise.resolve(
      options.query.status === "online"
        ? { rows: [{ player_pawn_id: 1, character_name: "A" }, { player_pawn_id: 2, character_name: "B", online_status: "Offline" }], totalCount: 2 }
        : { rows: [{ player_pawn_id: 3, character_name: "C" }], totalCount: 1 }));
    expect([...await readOnlineKeys({ call } as never)]).toEqual(["id:1"]);
    let now = 0;
    const directory = new FriendDirectory(() => ({ call }) as never, () => now);
    expect((await directory.all()).map((player) => player.name)).toEqual(["A", "B", "C"]);
    const reads = call.mock.calls.length;
    now = 60_000;
    await directory.all();
    expect(call.mock.calls.length).toBe(reads);
    // A failed refresh keeps the last good copy.
    now = 10 * 60_000;
    call.mockRejectedValue(new Error("down"));
    expect(await directory.all()).toHaveLength(3);
  });
});

describe("friend online alerts (#67)", () => {
  it("reports nothing on the first read and only characters that were not online before", () => {
    expect(newlyOnline(null, new Set(["id:1"]))).toEqual([]);
    expect(newlyOnline(new Set(["id:1"]), new Set(["id:1", "id:2"]))).toEqual(["id:2"]);
  });

  function storage(overrides: Partial<FriendStorage> = {}): FriendStorage {
    return { hasFollows: vi.fn().mockResolvedValue(true), claimAlerts: vi.fn().mockResolvedValue([]), ...overrides } as unknown as FriendStorage;
  }
  const log = { warn: vi.fn(), info: vi.fn(), debug: vi.fn() };

  it("primes on the first poll, then claims and sends one DM per follower", async () => {
    const alerts: FriendAlert[] = [
      { followId: 1, userId: "u1", playerName: "Chani" },
      { followId: 2, userId: "u2", playerName: "Chani" },
      { followId: 3, userId: "u1", playerName: "Stilgar" },
    ];
    const claimAlerts = vi.fn().mockResolvedValue(alerts);
    const store = storage({ claimAlerts });
    const online = [new Set(["id:1"]), new Set(["id:1", "id:2", "id:3"])];
    const sendDm = vi.fn().mockResolvedValue(undefined);
    const tick = createFriendAlertTick({ storage: store, guildId: "g", readOnline: () => Promise.resolve(online.shift()!), sendDm, log });
    await tick();
    expect(claimAlerts).not.toHaveBeenCalled();
    await tick();
    expect(claimAlerts).toHaveBeenCalledWith("g", ["id:2", "id:3"], ALERT_COOLDOWN_MINUTES);
    expect(sendDm.mock.calls.map(([user, own]) => [user, (own as FriendAlert[]).map((alert) => alert.followId)])).toEqual([["u1", [1, 3]], ["u2", [2]]]);
  });

  it("skips the Console while nobody follows anyone, and a closed DM never stops the others", async () => {
    const readOnline = vi.fn();
    await createFriendAlertTick({ storage: storage({ hasFollows: vi.fn().mockResolvedValue(false) }), guildId: "g", readOnline, sendDm: vi.fn(), log })();
    expect(readOnline).not.toHaveBeenCalled();

    const sets = [new Set<string>(), new Set(["id:1"])];
    const sendDm = vi.fn().mockRejectedValueOnce(new Error("Cannot send messages to this user")).mockResolvedValue(undefined);
    const tick = createFriendAlertTick({
      storage: storage({ claimAlerts: vi.fn().mockResolvedValue([{ followId: 1, userId: "a", playerName: "X" }, { followId: 2, userId: "b", playerName: "X" }]) }),
      guildId: "g",
      readOnline: () => Promise.resolve(sets.shift()!),
      sendDm,
      log,
    });
    await tick();
    await tick();
    expect(sendDm).toHaveBeenCalledTimes(2);
    expect(log.debug).toHaveBeenCalledOnce();
  });

  it("keeps the previous online set when a read fails, so nobody is reported twice", async () => {
    const claimAlerts = vi.fn().mockResolvedValue([]);
    const reads: Array<Set<string> | Error> = [new Set(["id:1"]), new Error("down"), new Set(["id:1"])];
    const tick = createFriendAlertTick({
      storage: storage({ claimAlerts }),
      guildId: "g",
      readOnline: () => {
        const next = reads.shift()!;
        return next instanceof Error ? Promise.reject(next) : Promise.resolve(next);
      },
      sendDm: vi.fn(),
      log,
    });
    await tick();
    await expect(tick()).rejects.toThrow("down");
    await tick();
    expect(claimAlerts).not.toHaveBeenCalled();
  });

  it("writes a DM with escaped names, four mute buttons and Pause all", () => {
    const alerts = Array.from({ length: 12 }, (_, index) => ({ followId: index + 1, userId: "u", playerName: index === 0 ? "*Chani*" : `Friend ${index}` }));
    const json = JSON.stringify(friendAlertMessage(alerts).components.map((component) => component.toJSON()));
    expect(json).toContain("\\\\*Chani\\\\*");
    expect(json).toContain("…and 2 more friends.");
    expect(json.match(/friends:mute:/g)).toHaveLength(4);
    expect(json).toContain("friends:pause");
    expect(friendAlertMessage(alerts).allowedMentions).toEqual({ parse: [] });
  });
});

describe("dashboard Friends DM switch (#67)", () => {
  it("skips the DM only when the dashboard says the Friends switch is off", async () => {
    const withSettings = (value: unknown) => ({ dashboardDmSettings: { status: vi.fn(() => (value instanceof Error ? Promise.reject(value) : Promise.resolve(value))) } }) as never;
    expect(await friendsDmOff(withSettings({ status: "ok", kinds: ["friends"], off: ["friends"] }), "u")).toBe(true);
    expect(await friendsDmOff(withSettings({ status: "ok", kinds: ["friends"], off: ["market"] }), "u")).toBe(false);
    expect(await friendsDmOff(withSettings({ status: "unavailable" }), "u")).toBe(false);
    expect(await friendsDmOff(withSettings(new Error("down")), "u")).toBe(false);
    expect(await friendsDmOff({ dashboardDmSettings: undefined } as never, "u")).toBe(false);
  });
});

describe("/friends text (#67)", () => {
  const follow = { id: 1, playerKey: "id:1", playerName: "Chani", muted: false };
  it("explains each add outcome", () => {
    expect(addedText({ kind: "added", follow }, "Chani").body).toContain("You now follow **Chani**");
    expect(addedText({ kind: "exists", follow, unmuted: true }, "Chani").body).toBe("Alerts for **Chani** are on again.");
    expect(addedText({ kind: "exists", follow, unmuted: false }, "Chani").body).toBe("You already follow **Chani**.");
    expect(addedText({ kind: "limit" }, "Chani").body).toContain(`${MAX_FOLLOWS} players`);
    expect(addedText({ kind: "hidden" }, "Chani").body).toBe("**Chani** has chosen not to be followed.");
  });

  it("lists follows, muted ones and paused or hidden states", () => {
    expect(listText([], true, false)).toBe("You don't follow anyone yet. Add a friend with /friends add.");
    const text = listText([follow, { ...follow, id: 2, playerName: "Stilgar", muted: true }], false, true);
    expect(text).toContain("You follow 2 of 20 players:");
    expect(text).toContain("- **Stilgar** (muted)");
    expect(text).toContain("Friend alerts are paused.");
    expect(text).toContain("Your character is hidden");
  });

  it("says how many follows a hide removed", () => {
    expect(hiddenText("Chani", 0)).toBe("Nobody can follow **Chani** now. Undo it with /friends show.");
    expect(hiddenText(null, 1)).toBe("Nobody can follow your character now. Undo it with /friends show.\n1 member no longer follows it.");
    expect(hiddenText(null, 3)).toContain("3 members no longer follow it.");
  });
});

describe("/friends online", () => {
  it("names only the followed players who are in game", () => {
    const follows = [{ id: 1, playerKey: "id:1", playerName: "Chani", muted: false }, { id: 2, playerKey: "id:2", playerName: "Jamis", muted: true }];
    expect(onlineText(follows, new Set(["id:2", "id:9"]))).toBe("1 of your 2 friends are in game:\n🟢 **Jamis**");
    expect(onlineText(follows, new Set())).toBe("None of your friends are in game right now.");
    expect(onlineText([], new Set())).toContain("/friends add");
  });
});
