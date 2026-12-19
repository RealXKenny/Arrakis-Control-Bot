import { afterEach, describe, expect, it, vi } from "vitest";

import {
  BROADCAST_HOLD_MS,
  broadcastLine,
  cleanBroadcastText,
  historyLine,
  holdBroadcast,
  parseBroadcastId,
  sendBroadcast,
  takeBroadcast,
  type BroadcastDeps,
  type HeldBroadcast,
} from "../../../src/modules/chat/broadcast/gameBroadcast.js";
import { pressBroadcastButton } from "../../../src/modules/chat/broadcast/gameBroadcastActions.js";
import { isKnownComponentInteraction } from "../../../src/support/interactions/componentCustomIds.js";

const GUILD = "200000000000000001";
const STAFF = "100000000000000001";
const OTHER = "100000000000000002";
const STAFF_ROLE = "300000000000000001";

const broadcast = (maps = ["HaggaBasin", "DeepDesert"]): HeldBroadcast => ({ userId: STAFF, guildId: GUILD, text: "Restart in 10 minutes", line: broadcastLine("Restart in 10 minutes"), maps });

function deps(overrides: Partial<BroadcastDeps> = {}) {
  const order: string[] = [];
  const storage = {
    start: vi.fn(() => (order.push("start"), Promise.resolve(7))),
    finish: vi.fn(() => (order.push("finish"), Promise.resolve())),
  };
  const value: BroadcastDeps = {
    storage,
    say: vi.fn((place: { kind: string; map?: string }) => (order.push(`say:${place.map}`), Promise.resolve())),
    mirror: vi.fn(() => Promise.resolve()),
    audit: vi.fn(() => (order.push("audit"), Promise.resolve())),
    warn: vi.fn(),
    staffLabel: "stilgar",
    ...overrides,
  };
  return { deps: value, storage, order };
}

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("broadcast text", () => {
  it("makes one clean game chat line with the staff tag", () => {
    expect(cleanBroadcastText("  Restart\nin\t10   minutes\u0007 ")).toBe("Restart in 10 minutes");
    expect(broadcastLine("Restart in 10 minutes")).toBe("[Staff] Restart in 10 minutes");
  });

  it("parses only well-formed button ids, which are registered", () => {
    expect(parseBroadcastId("game-broadcast:send:0123456789abcdef")).toEqual({ action: "send", token: "0123456789abcdef" });
    expect(parseBroadcastId("game-broadcast:cancel:0123456789abcdef")).toEqual({ action: "cancel", token: "0123456789abcdef" });
    expect(parseBroadcastId("game-broadcast:send:short")).toBeNull();
    expect(parseBroadcastId("trade-confirm:0123456789abcdef")).toBeNull();
    expect(isKnownComponentInteraction({ customId: "game-broadcast:send:0123456789abcdef", isButton: () => true, isAnySelectMenu: () => false } as never)).toBe(true);
  });
});

describe("held previews", () => {
  it("are single use, bound to their writer and expire after five minutes", () => {
    const now = Date.parse("2027-06-10T12:00:00Z");
    const token = holdBroadcast(broadcast(), now);
    expect(takeBroadcast(token, OTHER, now)).toBe("other");
    expect(takeBroadcast(token, STAFF, now)).toMatchObject({ userId: STAFF, line: "[Staff] Restart in 10 minutes" });
    expect(takeBroadcast(token, STAFF, now)).toBe("expired");
    const late = holdBroadcast(broadcast(), now);
    expect(takeBroadcast(late, STAFF, now + BROADCAST_HOLD_MS)).toBe("expired");
  });
});

describe("sendBroadcast", () => {
  it("logs first, says the line once per map, then finishes the row and posts the audit card", async () => {
    const { deps: value, storage, order } = deps();
    await expect(sendBroadcast(value, broadcast())).resolves.toEqual({ id: 7, sent: ["HaggaBasin", "DeepDesert"], failed: [] });
    expect(order).toEqual(["start", "say:HaggaBasin", "say:DeepDesert", "finish", "audit"]);
    expect(storage.start).toHaveBeenCalledWith({ guildId: GUILD, userId: STAFF, text: "Restart in 10 minutes", maps: ["HaggaBasin", "DeepDesert"] });
    expect(value.mirror).toHaveBeenCalledTimes(2);
    expect(value.audit).toHaveBeenCalledWith("Game chat broadcast", expect.arrayContaining(["**Message:** Restart in 10 minutes", "**Sent to:** HaggaBasin, DeepDesert"]));
  });

  it("sends nothing when the log row cannot be written", async () => {
    const { deps: value } = deps({ storage: { start: vi.fn(() => Promise.reject(new Error("database down"))), finish: vi.fn() } });
    await expect(sendBroadcast(value, broadcast())).rejects.toThrow("database down");
    expect(value.say).not.toHaveBeenCalled();
    expect(value.audit).not.toHaveBeenCalled();
  });

  it("records a failed map without resending it, and copies only confirmed maps to Discord", async () => {
    const say = vi.fn((place: { map?: string }) => (place.map === "DeepDesert" ? Promise.reject(new Error("not confirmed")) : Promise.resolve()));
    const { deps: value, storage } = deps({ say: say as never });
    await expect(sendBroadcast(value, broadcast())).resolves.toEqual({ id: 7, sent: ["HaggaBasin"], failed: ["DeepDesert"] });
    expect(say).toHaveBeenCalledTimes(2);
    expect(storage.finish).toHaveBeenCalledWith(7, ["HaggaBasin"], ["DeepDesert"]);
    expect(value.mirror).toHaveBeenCalledTimes(1);
    expect(value.audit).toHaveBeenCalledWith("Game chat broadcast", expect.arrayContaining(["**Not confirmed:** DeepDesert"]));
  });

  it("still reports the result when saving it, the Discord copy or the audit card fails", async () => {
    const { deps: value } = deps({
      storage: { start: vi.fn(() => Promise.resolve(7)), finish: vi.fn(() => Promise.reject(new Error("lost"))) },
      mirror: vi.fn(() => Promise.reject(new Error("webhook"))),
      audit: vi.fn(() => Promise.reject(new Error("no channel"))),
    });
    await expect(sendBroadcast(value, broadcast(["HaggaBasin"]))).resolves.toEqual({ id: 7, sent: ["HaggaBasin"], failed: [] });
    expect(value.warn).toHaveBeenCalledTimes(3);
  });
});

describe("history", () => {
  it("writes when, who, reach and the escaped text", () => {
    const line = historyLine({ id: 1, userId: STAFF, text: "Event at <#1> *now*", maps: ["A", "B"], sentMaps: ["A"], failedMaps: ["B"], status: "done", createdAt: new Date(1_800_000_000_000) });
    expect(line).toBe(`<t:1800000000:R> · <@${STAFF}> · Sent to 1 of 2 maps\n> Event at \\<\\#1\\> \\*now\\*`);
    expect(historyLine({ id: 2, userId: STAFF, text: "x", maps: ["A"], sentMaps: [], failedMaps: [], status: "sending", createdAt: new Date(0) })).toContain("Unfinished");
  });
});

describe("the preview buttons", () => {
  function press(customId: string, userId: string, roles: string[], client: Record<string, unknown> = {}) {
    return {
      customId,
      user: { id: userId, tag: "stilgar" },
      inCachedGuild: () => true,
      member: { roles: { cache: new Map(roles.map((role) => [role, {}])) } },
      client: { logger: { warn: vi.fn(), info: vi.fn(), debug: vi.fn(), error: vi.fn() }, auditLogger: { send: vi.fn(() => Promise.resolve()) }, ...client },
      reply: vi.fn(() => Promise.resolve()),
      update: vi.fn(() => Promise.resolve()),
      deferUpdate: vi.fn(() => Promise.resolve()),
      editReply: vi.fn(() => Promise.resolve()),
    };
  }
  const text = (mock: { mock: { calls: unknown[][] } }) => JSON.stringify(mock.mock.calls[0]?.[0]);

  it("refuses Send from a member without a staff role and keeps the preview", async () => {
    vi.stubEnv("MODERATOR_ROLE_ID", STAFF_ROLE);
    const token = holdBroadcast(broadcast());
    const interaction = press(`game-broadcast:send:${token}`, STAFF, []);
    await pressBroadcastButton(interaction as never);
    expect(text(interaction.reply)).toContain("configured staff role");
    const again = press(`game-broadcast:cancel:${token}`, STAFF, []);
    await pressBroadcastButton(again as never);
    expect(text(again.update)).toContain("Nothing was sent");
  });

  it("only lets the writer press, and an old preview says so", async () => {
    vi.stubEnv("MODERATOR_ROLE_ID", STAFF_ROLE);
    const token = holdBroadcast(broadcast());
    const stranger = press(`game-broadcast:send:${token}`, OTHER, [STAFF_ROLE]);
    await pressBroadcastButton(stranger as never);
    expect(text(stranger.reply)).toContain("Only the staff member who wrote");
    const expired = press("game-broadcast:send:0123456789abcdef", STAFF, [STAFF_ROLE]);
    await pressBroadcastButton(expired as never);
    expect(text(expired.reply)).toContain("expired");
  });

  it("sends once through the bridge and answers with the maps", async () => {
    vi.stubEnv("MODERATOR_ROLE_ID", STAFF_ROLE);
    const bridge = { sayInGame: vi.fn(() => Promise.resolve()), mirrorToDiscord: vi.fn(() => Promise.resolve()) };
    const storage = { start: vi.fn(() => Promise.resolve(3)), finish: vi.fn(() => Promise.resolve()), recent: vi.fn(), initialize: vi.fn() };
    const token = holdBroadcast(broadcast(["HaggaBasin"]));
    const interaction = press(`game-broadcast:send:${token}`, STAFF, [STAFF_ROLE], { chatBridge: bridge, gameBroadcasts: storage });
    await pressBroadcastButton(interaction as never);
    expect(interaction.deferUpdate).toHaveBeenCalledTimes(1);
    expect(bridge.sayInGame).toHaveBeenCalledWith({ kind: "map", map: "HaggaBasin" }, "[Staff] Restart in 10 minutes");
    expect(text(interaction.editReply)).toContain("Sent to game chat on 1 of 1 maps: HaggaBasin.");
    const repeat = press(`game-broadcast:send:${token}`, STAFF, [STAFF_ROLE], { chatBridge: bridge, gameBroadcasts: storage });
    await pressBroadcastButton(repeat as never);
    expect(bridge.sayInGame).toHaveBeenCalledTimes(1);
  });
});
