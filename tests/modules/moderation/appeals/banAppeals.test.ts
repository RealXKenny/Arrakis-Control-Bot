import { describe, expect, it, vi } from "vitest";

import type { AppealableBan, BanAppeal, BanAppealStorage } from "../../../../src/infrastructure/database/moderation/BanAppealRepository.js";
import { BanAppealService, type AppealGuild } from "../../../../src/modules/moderation/appeals/BanAppealService.js";
import { appealText, buildAppealCard, buildAppealModal, buildBanDm, buildDecisionDm, parseAppealButton, parseAppealModal, parseReviewButton } from "../../../../src/modules/moderation/appeals/banAppealCard.js";
import { translate } from "../../../../src/shared/i18n/botPhrases.js";

const GUILD = "123456789012345678";
const DAY = 86_400_000;

/** In-memory storage with the database's rules: one pending appeal per member, conditional decide/reopen. */
function memoryStorage() {
  const bans = new Map<string, AppealableBan>();
  const appeals: BanAppeal[] = [];
  let clock = Date.parse("2027-01-01T00:00:00Z");
  const tick = (): Date => new Date(clock += 1_000);
  const storage: BanAppealStorage = {
    initialize: () => Promise.resolve(),
    recordBan: (ban) => {
      const recorded = { ...ban, bannedAt: tick() };
      bans.set(`${ban.guildId}:${ban.userId}`, recorded);
      return Promise.resolve(recorded);
    },
    ban: (guildId, userId) => Promise.resolve(bans.get(`${guildId}:${userId}`) ?? null),
    appeals: (guildId, userId, bannedAt) => Promise.resolve(appeals.filter((a) => a.guildId === guildId && a.userId === userId && a.bannedAt.getTime() === bannedAt.getTime()).reverse()),
    countAppeals: (guildId, userId) => Promise.resolve(appeals.filter((a) => a.guildId === guildId && a.userId === userId).length),
    create: (appeal) => {
      if (appeals.some((a) => a.guildId === appeal.guildId && a.userId === appeal.userId && a.status === "pending")) return Promise.resolve(null);
      const created: BanAppeal = { ...appeal, id: appeals.length + 1, status: "pending", messageId: null, createdAt: tick(), decidedBy: null, decidedAt: null };
      appeals.push(created);
      return Promise.resolve({ ...created });
    },
    setMessage: (id, messageId) => {
      const found = appeals.find((a) => a.id === id);
      if (found) found.messageId = messageId;
      return Promise.resolve();
    },
    discard: (id) => {
      const index = appeals.findIndex((a) => a.id === id && a.status === "pending");
      if (index >= 0) appeals.splice(index, 1);
      return Promise.resolve();
    },
    get: (id) => Promise.resolve(appeals.find((a) => a.id === id) ?? null),
    decide: (id, status, decidedBy) => {
      const found = appeals.find((a) => a.id === id && a.status === "pending");
      if (!found) return Promise.resolve(null);
      Object.assign(found, { status, decidedBy, decidedAt: tick() });
      return Promise.resolve({ ...found });
    },
    reopen: (id) => {
      const found = appeals.find((a) => a.id === id && a.status === "accepted");
      if (found) Object.assign(found, { status: "pending", decidedBy: null, decidedAt: null });
      return Promise.resolve();
    },
  };
  return { storage, appeals, now: () => clock, advance: (ms: number) => { clock += ms; } };
}

/** A server where "u1" is banned. `fail` makes one Discord call reject, as when permissions or DMs are missing. */
function fakeGuild(fail: { postCard?: boolean; unban?: boolean; dm?: boolean } = {}) {
  const banned = new Set<string>(["u1"]);
  const guild = {
    id: GUILD,
    name: "Arrakis",
    isBanned: vi.fn((userId: string) => Promise.resolve(banned.has(userId))),
    unban: vi.fn<(userId: string, reason: string) => Promise<void>>((userId) => {
      if (fail.unban) return Promise.reject(new Error("Missing Permissions"));
      banned.delete(userId);
      return Promise.resolve();
    }),
    postCard: vi.fn<(card: unknown, threadName: string) => Promise<string>>(() => (fail.postCard ? Promise.reject(new Error("Missing Access")) : Promise.resolve("900000000000000001"))),
    editCard: vi.fn<(messageId: string, card: unknown) => Promise<void>>(() => Promise.resolve()),
    username: vi.fn(() => Promise.resolve("Paul")),
    dm: vi.fn<(userId: string, payload: unknown) => Promise<void>>(() => (fail.dm ? Promise.reject(new Error("Cannot send messages to this user")) : Promise.resolve())),
  } satisfies AppealGuild;
  return { guild, banned };
}

function setup(cooldownDays = 30) {
  const memory = memoryStorage();
  const log = { info: vi.fn(), warn: vi.fn() };
  const warnings = vi.fn(() => Promise.resolve({ activePoints: 2, totalCount: 3, recent: [{ points: 2, reason: "spam", createdAt: new Date() }] }));
  const service = new BanAppealService({ channelId: "1", cooldownDays }, memory.storage, warnings, log, memory.now);
  return { ...memory, log, service };
}

const flatten = (value: unknown): string => JSON.stringify(value);

describe("ban appeal ids and messages (#54)", () => {
  it("parses only well-formed ids", () => {
    expect(parseAppealButton(`ban-appeal:${GUILD}`)).toBe(GUILD);
    expect(parseAppealButton("ban-appeal:abc")).toBeNull();
    expect(parseAppealModal(`ban-appeal-modal:${GUILD}`)).toBe(GUILD);
    expect(parseAppealModal(`ban-appeal:${GUILD}`)).toBeNull();
    expect(parseReviewButton("ban-appeal-review:accept:12")).toEqual({ decision: "accept", appealId: 12 });
    expect(parseReviewButton("ban-appeal-review:decline:3")).toEqual({ decision: "decline", appealId: 3 });
    expect(parseReviewButton("ban-appeal-review:delete:3")).toBeNull();
    expect(parseReviewButton("ban-appeal-review:accept:")).toBeNull();
  });

  it("puts an Appeal button for the server on the ban DM, without pinging anyone", () => {
    const dm = buildBanDm("Arrakis *Sietch*", "Spamming", GUILD);
    expect(dm.content).toContain("You were banned from **Arrakis \\*Sietch\\***.");
    expect(dm.content).toContain("**Reason:** Spamming");
    expect(flatten(dm.components)).toContain(`"custom_id":"ban-appeal:${GUILD}"`);
    expect(dm.allowedMentions).toEqual({ parse: [] });
  });

  it("asks why the ban should be lifted, with an optional second answer", () => {
    const modal = flatten(buildAppealModal(GUILD).toJSON());
    expect(modal).toContain(`"custom_id":"ban-appeal-modal:${GUILD}"`);
    expect(modal).toContain("Why should the ban be lifted?");
    expect(modal).toContain("What will you do differently?");
    expect(appealText(" I was wrong ", "")).toBe("I was wrong");
    expect(appealText("I was wrong", " stay calm ")).toBe("I was wrong\n\nWhat I will do differently: stay calm");
    expect(appealText("x".repeat(2_000), "").length).toBe(1_000);
  });

  it("quotes the appeal on the staff card and escapes Markdown", () => {
    const ban = { guildId: GUILD, userId: "u1", reason: "spam", bannedBy: "s1", bannedAt: new Date() };
    const appeal: BanAppeal = { id: 4, guildId: GUILD, userId: "u1", bannedAt: ban.bannedAt, answer: "line one\n**bold** @everyone", status: "pending", messageId: null, createdAt: new Date(), decidedBy: null, decidedAt: null };
    const card = buildAppealCard(appeal, { username: "Paul", ban, warnings: null, earlierAppeals: 1 });
    const text = flatten(card.components.map((c) => c.toJSON()));
    expect(text).toContain("## Ban appeal #4");
    expect(text).toContain("> line one");
    expect(text).toContain("\\\\*\\\\*bold\\\\*\\\\*");
    expect(text).toContain("**Warnings:** not available");
    expect(text).toContain("ban-appeal-review:accept:4");
    expect(text).toContain("ban-appeal-review:decline:4");
    expect(card.allowedMentions).toEqual({ parse: [] });
  });

  it("tells a declined member when they can appeal again, or that it is final", () => {
    expect(buildDecisionDm("Arrakis", false, new Date(86_400_000)).content).toContain("You can appeal again from <t:86400:f>.");
    expect(buildDecisionDm("Arrakis", false, null).content).toContain("This decision is final.");
    expect(buildDecisionDm("Arrakis", true, null).content).toContain("You are no longer banned from **Arrakis** and can join again.");
  });

  it("translates every line of the member's messages", () => {
    const lines = [
      ...(buildBanDm("Arrakis", "Spamming", GUILD).content ?? "").split("\n"),
      ...(buildDecisionDm("Arrakis", false, new Date(0)).content ?? "").split("\n"),
      ...(buildDecisionDm("Arrakis", true, null).content ?? "").split("\n"),
      "Appeal", "Appeal your ban", "This decision is final.",
    ];
    for (const line of lines) expect(translate("de", line), line).not.toBe(line);
  });
});

describe("ban appeal rules (#54)", () => {
  it("only lets a member appeal a ban made with the bot that is still in place", async () => {
    const { service } = setup();
    const { guild, banned } = fakeGuild();
    expect(await service.check(guild, "u1")).toEqual({ kind: "not-banned" });
    await service.recordBan(GUILD, "u1", "spam", "s1");
    expect((await service.check(guild, "u1")).kind).toBe("ok");
    banned.delete("u1");
    expect(await service.check(guild, "u1")).toEqual({ kind: "not-banned" });
  });

  it("posts one appeal at a time with the member's history, and saves the card's message", async () => {
    const { service, appeals } = setup();
    const { guild } = fakeGuild();
    await service.recordBan(GUILD, "u1", "spam", "s1");
    const sent = await service.submit(guild, "u1", "I am sorry and it won't happen again.");
    expect(sent.kind).toBe("sent");
    expect(guild.postCard).toHaveBeenCalledWith(expect.anything(), "Appeal #1: Paul");
    expect(flatten(guild.postCard.mock.calls[0]![0])).toContain("**Warnings:** 3 in total, 2 points still counting");
    expect(appeals[0]!.messageId).toBe("900000000000000001");
    expect(await service.submit(guild, "u1", "again")).toEqual({ kind: "pending" });
    expect(guild.postCard).toHaveBeenCalledTimes(1);
  });

  it("removes an appeal whose card can't be posted, so the member can try again", async () => {
    const { service, appeals, log } = setup();
    const { guild } = fakeGuild({ postCard: true });
    await service.recordBan(GUILD, "u1", "spam", "s1");
    expect(await service.submit(guild, "u1", "please")).toEqual({ kind: "failed" });
    expect(appeals).toHaveLength(0);
    expect(log.warn).toHaveBeenCalled();
  });

  it("accepting unbans, closes the card and DMs the member", async () => {
    const { service } = setup();
    const { guild, banned } = fakeGuild();
    await service.recordBan(GUILD, "u1", "spam", "s1");
    await service.submit(guild, "u1", "please");
    expect(await service.decide(guild, 1, "accept", "s2")).toBe("accepted");
    expect(banned.has("u1")).toBe(false);
    expect(guild.unban).toHaveBeenCalledWith("u1", "Ban appeal #1 accepted by s2");
    expect(flatten(guild.editCard.mock.calls[0])).toContain("Ban appeal #1 accepted");
    expect(flatten(guild.dm.mock.calls[0])).toContain("Your ban appeal was accepted");
    expect(await service.decide(guild, 1, "decline", "s3")).toBe("already-decided");
  });

  it("keeps the appeal open when Discord refuses the unban", async () => {
    const { service, appeals } = setup();
    const { guild } = fakeGuild({ unban: true });
    await service.recordBan(GUILD, "u1", "spam", "s1");
    await service.submit(guild, "u1", "please");
    expect(await service.decide(guild, 1, "accept", "s2")).toBe("unban-failed");
    expect(appeals[0]!.status).toBe("pending");
    expect(guild.dm).not.toHaveBeenCalled();
  });

  it("lets a declined member appeal again only after the cooldown", async () => {
    const { service, advance } = setup(30);
    const { guild } = fakeGuild();
    await service.recordBan(GUILD, "u1", "spam", "s1");
    await service.submit(guild, "u1", "please");
    expect(await service.decide(guild, 1, "decline", "s2")).toBe("declined");
    expect(flatten(guild.dm.mock.calls[0])).toContain("You can appeal again from");
    expect((await service.check(guild, "u1")).kind).toBe("cooldown");
    advance(31 * DAY);
    expect((await service.check(guild, "u1")).kind).toBe("ok");
  });

  it("makes a declined appeal final with a cooldown of 0, until a new ban", async () => {
    const { service } = setup(0);
    const { guild } = fakeGuild();
    await service.recordBan(GUILD, "u1", "spam", "s1");
    await service.submit(guild, "u1", "please");
    await service.decide(guild, 1, "decline", "s2");
    expect(flatten(guild.dm.mock.calls[0])).toContain("This decision is final.");
    expect(await service.check(guild, "u1")).toEqual({ kind: "final" });
    await service.recordBan(GUILD, "u1", "raiding", "s1");
    expect((await service.check(guild, "u1")).kind).toBe("ok");
  });

  it("refuses a decision from another server's card", async () => {
    const { service } = setup();
    const { guild } = fakeGuild();
    await service.recordBan(GUILD, "u1", "spam", "s1");
    await service.submit(guild, "u1", "please");
    expect(await service.decide({ ...guild, id: "999999999999999999" }, 1, "accept", "s2")).toBe("missing");
    expect(await service.decide(guild, 42, "accept", "s2")).toBe("missing");
  });

  it("still decides when the decision DM can't be sent", async () => {
    const { service, log } = setup();
    const { guild } = fakeGuild({ dm: true });
    await service.recordBan(GUILD, "u1", "spam", "s1");
    await service.submit(guild, "u1", "please");
    expect(await service.decide(guild, 1, "decline", "s2")).toBe("declined");
    expect(log.warn).toHaveBeenCalledWith(expect.stringContaining("Could not DM u1"), expect.any(Error));
  });
});
