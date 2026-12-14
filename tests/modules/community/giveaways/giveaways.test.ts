import { describe, expect, it, vi } from "vitest";

import type { Giveaway, GiveawayStorage } from "../../../../src/infrastructure/database/giveaways/GiveawayRepository.js";
import { GiveawayService, buildGiveawayMessage, drawWinners, parseEnterId } from "../../../../src/modules/community/giveaways/GiveawayService.js";

const base: Giveaway = { id: 7, guildId: "g", channelId: "c", messageId: "m", hostId: "111111111111111111", prize: "10,000 Solari", winnerCount: 2, endsAt: new Date(60_000), ended: false, winnerIds: [] };

function storage(overrides: Partial<GiveawayStorage> = {}): GiveawayStorage {
  return {
    initialize: vi.fn(), create: vi.fn(), setMessage: vi.fn(), get: vi.fn().mockResolvedValue(base), listActive: vi.fn().mockResolvedValue([]), countActive: vi.fn().mockResolvedValue(0),
    toggleEntry: vi.fn().mockResolvedValue(true), countEntries: vi.fn().mockResolvedValue(3), entrants: vi.fn().mockResolvedValue(["a", "b", "c"]),
    claimDue: vi.fn().mockResolvedValue([]), endNow: vi.fn().mockResolvedValue(null), setWinners: vi.fn(),
    ...overrides,
  };
}

function client() {
  const edit = vi.fn().mockResolvedValue(undefined);
  const send = vi.fn().mockResolvedValue({ id: "m" });
  const channel = { isSendable: () => true, send, messages: { fetch: vi.fn().mockResolvedValue({ edit }) } };
  return { edit, send, client: { isReady: () => true, guilds: { cache: new Map([["g", {}]]) }, channels: { fetch: vi.fn().mockResolvedValue(channel) } } };
}

describe("giveaways", () => {
  it("draws distinct winners and leaves out earlier winners", () => {
    const winners = drawWinners(["a", "b", "c", "d"], 3, ["a"]);
    expect(new Set(winners).size).toBe(3);
    expect(winners).not.toContain("a");
    expect(drawWinners(["a"], 5)).toEqual(["a"]);
    expect(drawWinners([], 1)).toEqual([]);
  });

  it("reads only well-formed Enter buttons", () => {
    expect(parseEnterId("giveaway-enter:12")).toBe(12);
    expect(parseEnterId("giveaway-enter:x")).toBeNull();
  });

  it("shows the prize, entries and an Enter button, and the winners once ended", () => {
    const running = JSON.stringify(buildGiveawayMessage(base, 3));
    expect(running).toContain("10,000 Solari");
    expect(running).toContain("**Entries:** 3");
    expect(running).toContain("giveaway-enter:7");
    const ended = JSON.stringify(buildGiveawayMessage({ ...base, ended: true, winnerIds: ["222222222222222222"] }, 3));
    expect(ended).toContain("<@222222222222222222>");
    expect(ended).toContain("Giveaway ended");
  });

  it("ends due giveaways once, draws winners and announces them", async () => {
    const store = storage({ claimDue: vi.fn().mockResolvedValue([base]) });
    const { client: discord, send, edit } = client();
    await new GiveawayService(discord as never, store, { error: vi.fn() }).tick();
    const winners = vi.mocked(store.setWinners).mock.calls[0]![1];
    expect(winners).toHaveLength(2);
    expect(edit).toHaveBeenCalledOnce();
    expect(send.mock.calls[0]![0].content).toContain("Congratulations");
    expect(send.mock.calls[0]![0].allowedMentions.users).toEqual([...winners, base.hostId]);
  });

  it("won't let members enter a giveaway that has ended", async () => {
    const store = storage({ get: vi.fn().mockResolvedValue({ ...base, ended: true }) });
    expect(await new GiveawayService(client().client as never, store, { error: vi.fn() }).toggle("g", 7, "u")).toBeNull();
    expect(store.toggleEntry).not.toHaveBeenCalled();
  });

  it("rerolls one new winner who hasn't won yet", async () => {
    const store = storage({ get: vi.fn().mockResolvedValue({ ...base, ended: true, winnerIds: ["a", "b"] }) });
    const result = await new GiveawayService(client().client as never, store, { error: vi.fn() }).reroll("g", 7);
    expect(result?.winner).toBe("c");
  });
});
