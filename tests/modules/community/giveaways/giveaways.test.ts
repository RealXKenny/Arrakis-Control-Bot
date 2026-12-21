import { describe, expect, it, vi } from "vitest";

import type { Giveaway, GiveawayStorage } from "../../../../src/infrastructure/database/giveaways/GiveawayRepository.js";
import { GiveawayService, buildGiveawayMessage, drawWinners, parseEnterId } from "../../../../src/modules/community/giveaways/GiveawayService.js";
import { NO_RULES, describeRules, entryRefusal } from "../../../../src/modules/community/giveaways/giveawayRules.js";
import { translate } from "../../../../src/shared/i18n/botPhrases.js";
import { parseGiveawayStart } from "../../../../src/modules/community/giveaways/giveawaySchedule.js";

const base: Giveaway = { id: 7, guildId: "g", channelId: "c", messageId: "m", hostId: "111111111111111111", prize: "10,000 Solari", winnerCount: 2, endsAt: new Date(60_000), ended: false, winnerIds: [], startsAt: null, posted: true, rules: NO_RULES };

function storage(overrides: Partial<GiveawayStorage> = {}): GiveawayStorage {
  return {
    initialize: vi.fn(), create: vi.fn(), setMessage: vi.fn(), get: vi.fn().mockResolvedValue(base), listActive: vi.fn().mockResolvedValue([]), countActive: vi.fn().mockResolvedValue(0),
    toggleEntry: vi.fn().mockResolvedValue(true), countEntries: vi.fn().mockResolvedValue(3), entrants: vi.fn().mockResolvedValue(["a", "b", "c"]),
    claimDue: vi.fn().mockResolvedValue([]), claimStarts: vi.fn().mockResolvedValue([]), endNow: vi.fn().mockResolvedValue(null), setWinners: vi.fn(),
    hasEntry: vi.fn().mockResolvedValue(false), logReroll: vi.fn(), replacedWinners: vi.fn().mockResolvedValue([]),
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
    const result = await new GiveawayService(client().client as never, store, { error: vi.fn() }).reroll("g", 7, "staff");
    expect(result).not.toBe("notWinner");
    expect(result && result !== "notWinner" ? result.winner : undefined).toBe("c");
    expect(store.setWinners).toHaveBeenCalledWith(7, ["a", "b", "c"]);
    expect(store.logReroll).toHaveBeenCalledWith({ giveawayId: 7, guildId: "g", staffId: "staff", replacedId: null, winnerId: "c" });
  });

  it("replaces only the chosen winner and keeps the others", async () => {
    const store = storage({ get: vi.fn().mockResolvedValue({ ...base, ended: true, winnerIds: ["a", "b"] }) });
    const service = new GiveawayService(client().client as never, store, { error: vi.fn() });
    const result = await service.reroll("g", 7, "staff", "a");
    expect(result && result !== "notWinner" ? [result.winner, result.replaced] : result).toEqual(["c", "a"]);
    expect(store.setWinners).toHaveBeenCalledWith(7, ["c", "b"]);
    expect(store.logReroll).toHaveBeenCalledWith({ giveawayId: 7, guildId: "g", staffId: "staff", replacedId: "a", winnerId: "c" });
    expect(await service.reroll("g", 7, "staff", "z")).toBe("notWinner");
  });

  it("never redraws a winner an earlier reroll replaced, and logs a reroll that found nobody", async () => {
    const store = storage({ get: vi.fn().mockResolvedValue({ ...base, ended: true, winnerIds: ["b"] }), replacedWinners: vi.fn().mockResolvedValue(["a", "c"]) });
    const { client: discord, send } = client();
    const result = await new GiveawayService(discord as never, store, { error: vi.fn() }).reroll("g", 7, "staff", "b");
    expect(result && result !== "notWinner" ? result.winner : undefined).toBeNull();
    expect(store.setWinners).not.toHaveBeenCalled();
    expect(send).not.toHaveBeenCalled();
    expect(store.logReroll).toHaveBeenCalledWith({ giveawayId: 7, guildId: "g", staffId: "staff", replacedId: "b", winnerId: null });
  });

  it("lists every entry rule a member misses, and refuses when a source can't be read", () => {
    const rules = { requireLinked: true, minLevel: 10, roleId: "999" };
    expect(entryRefusal(rules, { linked: true, level: 12, roleIds: ["999"] })).toBeNull();
    const refusal = entryRefusal(rules, { linked: false, level: 3, roleIds: [] });
    expect(refusal).toContain("<@&999>");
    expect(refusal).toContain("level 10 or higher; you're level 3.");
    expect(refusal).toContain("\n- You need to link your game character");
    expect(refusal?.split("\n")).toHaveLength(4);
    expect(entryRefusal(rules, { linked: true, level: null, roleIds: ["999"] })).toContain("can't check your level");
    expect(entryRefusal(rules, { linked: null, level: 12, roleIds: ["999"] })).toContain("can't check your linked character");
    expect(entryRefusal(NO_RULES, { linked: null, level: null, roleIds: [] })).toBeNull();
    expect(describeRules(rules)).toBe("Linked character · Level 10+ · <@&999>");
    expect(describeRules(NO_RULES)).toBeNull();
  });

  it("translates every refusal line and the Who can enter line", () => {
    const refusal = entryRefusal({ requireLinked: true, minLevel: 10, roleId: "999" }, { linked: false, level: 3, roleIds: [] })!;
    const german = translate("de", refusal);
    expect(german).toContain("Du kannst bei diesem Gewinnspiel noch nicht mitmachen:");
    expect(german).toContain("- Du brauchst die Rolle <@&999>.");
    expect(german).toContain("Level 10 sein; du bist Level 3.");
    expect(german).toContain("- Du musst deinen Spielcharakter");
    expect(translate("ja", `**Who can enter:** ${describeRules({ requireLinked: true, minLevel: 5, roleId: null })}`)).toBe("**参加条件:** 連携済みキャラクター · レベル 5+");
  });

  it("checks entry rules only when joining, and shows them on the post", async () => {
    const ruled = { ...base, rules: { requireLinked: false, minLevel: 5, roleId: null } };
    expect(JSON.stringify(buildGiveawayMessage(ruled, 0))).toContain("Level 5+");
    const store = storage({ get: vi.fn().mockResolvedValue(ruled) });
    const service = new GiveawayService(client().client as never, store, { error: vi.fn() });
    const facts = vi.fn().mockResolvedValue({ linked: null, level: 2, roleIds: [] });
    expect(await service.toggle("g", 7, "u", facts)).toEqual({ refused: expect.stringContaining("level 5 or higher") });
    expect(store.toggleEntry).not.toHaveBeenCalled();
    expect(await service.toggle("g", 7, "u")).toEqual({ refused: expect.stringContaining("can't check") });

    vi.mocked(store.hasEntry).mockResolvedValue(true);
    facts.mockClear();
    vi.mocked(store.toggleEntry).mockResolvedValue(false);
    expect(await service.toggle("g", 7, "u", facts)).toBe(false);
    expect(facts).not.toHaveBeenCalled();
  });

  it("keeps a scheduled giveaway unposted until its start time, then posts it once", async () => {
    const startsAt = new Date(120_000);
    const scheduled = { ...base, messageId: null, startsAt, posted: false, endsAt: new Date(180_000) };
    const store = storage({ create: vi.fn().mockResolvedValue(scheduled) });
    const { client: discord, send } = client();
    const service = new GiveawayService(discord as never, store, { error: vi.fn() }, () => 1_000);
    const created = await service.create({ guildId: "g", channelId: "c", hostId: base.hostId, prize: base.prize, winnerCount: 1, endsAt: scheduled.endsAt, startsAt });
    expect(created.posted).toBe(false);
    expect(vi.mocked(store.create).mock.calls[0]![0].startsAt).toBe(startsAt);
    expect(send).not.toHaveBeenCalled();

    vi.mocked(store.claimStarts).mockResolvedValueOnce([{ ...scheduled, posted: true }]);
    await service.tick();
    expect(send).toHaveBeenCalledOnce();
    expect(JSON.stringify(send.mock.calls[0]![0])).toContain("giveaway-enter:7");
    expect(store.setMessage).toHaveBeenCalledWith(7, "m");
  });

  it("cancels an unposted scheduled giveaway without drawing or announcing", async () => {
    const store = storage({ endNow: vi.fn().mockResolvedValue({ ...base, messageId: null, posted: false, startsAt: new Date(120_000) }) });
    const { client: discord, send } = client();
    const ended = await new GiveawayService(discord as never, store, { error: vi.fn() }).endNow("g", 7);
    expect(ended?.posted).toBe(false);
    expect(store.setWinners).not.toHaveBeenCalled();
    expect(send).not.toHaveBeenCalled();
  });

  it("reads scheduled start times as delays or Eastern dates", () => {
    const now = Date.UTC(2026, 11, 14, 22, 0); // 5 PM Eastern on December 14, 2026
    expect(parseGiveawayStart("2d", now)).toBe(now + 2 * 86_400_000);
    expect(parseGiveawayStart("in 3 hours", now)).toBe(now + 3 * 3_600_000);
    // 12:00 PM Eastern (UTC-5 in December) is 17:00 UTC.
    expect(parseGiveawayStart("12-18", now)).toBe(Date.UTC(2026, 11, 18, 17, 0));
    expect(parseGiveawayStart("2026-12-18 18:00", now)).toBe(Date.UTC(2026, 11, 18, 23, 0));
    expect(parseGiveawayStart("12-24 6pm", now)).toBe(Date.UTC(2026, 11, 24, 23, 0));
    expect(parseGiveawayStart("2027-01-10 12am", now)).toBe(Date.UTC(2027, 0, 10, 5, 0));
    // A month and day already past this year means next year, which is more than 60 days away.
    expect(parseGiveawayStart("12-01", now)).toBeNull();
    expect(parseGiveawayStart("2026-12-01", now)).toBeNull();
    expect(parseGiveawayStart("2026-02-30", now)).toBeNull();
    expect(parseGiveawayStart("12-18 25:00", now)).toBeNull();
    expect(parseGiveawayStart("next friday", now)).toBeNull();
    expect(parseGiveawayStart("90d", now)).toBeNull();
  });
});
