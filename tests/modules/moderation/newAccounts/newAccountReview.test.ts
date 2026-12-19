import { describe, expect, it } from "vitest";

import type { NewAccountHold, NewAccountReviewStorage } from "../../../../src/infrastructure/database/moderation/NewAccountReviewRepository.js";
import { buildHeldDm, buildReviewCard, buildReviewClosed, describeAccountAge, isNewAccount, parseReviewButton, type ReviewCard } from "../../../../src/modules/moderation/newAccounts/newAccountCard.js";
import { NewAccountReviewService, type ReviewGuildHandle, type ReviewMemberHandle } from "../../../../src/modules/moderation/newAccounts/NewAccountReviewService.js";

const DAY = 86_400_000;
const NOW = 100 * DAY;
const HOLD_ROLE = "222222222222222222";
const VERIFIED = "333333333333333333";
const config = { minAgeDays: 7, reviewChannelId: "111111111111111111", holdRoleId: HOLD_ROLE, dmMember: true };
const quiet = { info: () => undefined, warn: () => undefined };

function memoryStorage(initial: NewAccountHold[] = []): NewAccountReviewStorage & { rows: Map<string, NewAccountHold> } {
  const rows = new Map(initial.map((hold) => [`${hold.guildId}:${hold.userId}`, hold]));
  return {
    rows,
    initialize: () => Promise.resolve(),
    loadAll: () => Promise.resolve([...rows.values()]),
    save: (hold) => { rows.set(`${hold.guildId}:${hold.userId}`, { ...hold }); return Promise.resolve(); },
    setReviewMessage: (guildId, userId, channelId, messageId) => {
      const row = rows.get(`${guildId}:${userId}`);
      if (row) Object.assign(row, { reviewChannelId: channelId, reviewMessageId: messageId });
      return Promise.resolve();
    },
    remove: (guildId, userId) => {
      const row = rows.get(`${guildId}:${userId}`) ?? null;
      rows.delete(`${guildId}:${userId}`);
      return Promise.resolve(row);
    },
  };
}

type FakeMember = ReviewMemberHandle & { roles: Set<string>; dms: string[]; kicked: boolean };

function fakeGuild() {
  const members = new Map<string, FakeMember>();
  const cards = new Map<string, ReviewCard>();
  const edits: Array<{ messageId: string; text: string }> = [];
  let next = 0;
  const guild: ReviewGuildHandle = {
    id: "guild",
    name: "Crimson Skies",
    member: (id) => Promise.resolve(members.get(id) ?? null),
    postCard: (_channelId, payload) => { const id = `card-${++next}`; cards.set(id, payload); return Promise.resolve(id); },
    editCard: (_channelId, messageId, payload) => { edits.push({ messageId, text: JSON.stringify(payload.components.map((c) => c.toJSON())) }); return Promise.resolve(); },
  };
  const addMember = (id: string, ageDays: number, extra: Partial<FakeMember> = {}): FakeMember => {
    const member: FakeMember = {
      id, username: `user${id}`, bot: false, pending: false, accountCreatedAt: NOW - ageDays * DAY, kickable: true,
      roles: new Set(), dms: [], kicked: false,
      hasRole: (roleId) => member.roles.has(roleId),
      addRole: (roleId) => { member.roles.add(roleId); return Promise.resolve(); },
      removeRole: (roleId) => { member.roles.delete(roleId); return Promise.resolve(); },
      kick: () => { member.kicked = true; members.delete(id); return Promise.resolve(); },
      sendDm: (payload) => { member.dms.push(String(payload.content)); return Promise.resolve(); },
      ...extra,
    };
    members.set(id, member);
    return member;
  };
  return { guild, members, cards, edits, addMember };
}

describe("new account review rules (#80)", () => {
  it("holds accounts younger than the minimum age only", () => {
    expect(isNewAccount(NOW - 6 * DAY, NOW, 7)).toBe(true);
    expect(isNewAccount(NOW - 7 * DAY, NOW, 7)).toBe(false);
    expect(describeAccountAge(new Date(NOW - 3 * DAY - 5), new Date(NOW))).toBe("3 days");
    expect(describeAccountAge(new Date(NOW - 5 * 3_600_000), new Date(NOW))).toBe("5 hours");
    expect(describeAccountAge(new Date(NOW - 60_000), new Date(NOW))).toBe("under an hour");
  });

  it("reads only well-formed review buttons", () => {
    expect(parseReviewButton("new-account:approve:423456789012345678")).toEqual({ action: "approve", userId: "423456789012345678" });
    expect(parseReviewButton("new-account:kick:423456789012345678")).toEqual({ action: "kick", userId: "423456789012345678" });
    expect(parseReviewButton("new-account:ban:423456789012345678")).toBeNull();
    expect(parseReviewButton("new-account:kick:../x")).toBeNull();
  });

  it("builds a card with two buttons that never pings, and a closed card with none", () => {
    const subject = { userId: "423456789012345678", username: "sand", accountCreatedAt: new Date(NOW - DAY), heldAt: new Date(NOW) };
    const card = buildReviewCard(subject, 7);
    const json = JSON.stringify(card.components.map((c) => c.toJSON()));
    expect(card.allowedMentions).toEqual({ parse: [] });
    expect(json).toContain("new-account:approve:423456789012345678");
    expect(json).toContain("new-account:kick:423456789012345678");
    expect(json).toContain("1 day before joining");
    const closed = JSON.stringify(buildReviewClosed(subject, 7, "approved", "999999999999999999", new Date(NOW)).components.map((c) => c.toJSON()));
    expect(closed).toContain("Approved by");
    expect(closed).not.toContain("new-account:");
  });

  it("writes the DM as whole lines with the server name and age", () => {
    const text = String(buildHeldDm("Crimson Skies", 7).content);
    expect(text).toContain("You joined **Crimson Skies**.");
    expect(text).toContain("Discord accounts younger than 7 days are checked by staff");
    expect(String(buildHeldDm("X", 1).content)).toContain("younger than 1 day are");
  });
});

describe("new account review service (#80)", () => {
  it("holds a new account: limited role, DM, card, saved, and skipped by verification", async () => {
    const storage = memoryStorage();
    const service = new NewAccountReviewService(config, storage, quiet, () => NOW);
    const f = fakeGuild();
    const member = f.addMember("1", 2);
    expect(await service.holdJoin(f.guild, member)).toBe(true);
    expect(service.isHeld("guild", "1")).toBe(true);
    expect(member.roles.has(HOLD_ROLE)).toBe(true);
    expect(member.dms[0]).toContain("Crimson Skies");
    expect(f.cards.size).toBe(1);
    expect(storage.rows.get("guild:1")).toMatchObject({ username: "user1", reviewMessageId: "card-1", reviewChannelId: config.reviewChannelId });
  });

  it("lets old accounts and bots in as usual", async () => {
    const service = new NewAccountReviewService(config, memoryStorage(), quiet, () => NOW);
    const f = fakeGuild();
    expect(await service.holdJoin(f.guild, f.addMember("1", 30))).toBe(false);
    expect(await service.holdJoin(f.guild, f.addMember("2", 0, { bot: true }))).toBe(false);
    expect(f.cards.size).toBe(0);
  });

  it("keeps the member held when the DM, the role or the card fails", async () => {
    const service = new NewAccountReviewService(config, memoryStorage(), quiet, () => NOW);
    const f = fakeGuild();
    f.guild.postCard = () => Promise.reject(new Error("Missing Access"));
    const member = f.addMember("1", 1, { sendDm: () => Promise.reject(new Error("Cannot send messages to this user")), addRole: () => Promise.reject(new Error("Missing Permissions")) });
    expect(await service.holdJoin(f.guild, member)).toBe(true);
    expect(service.isHeld("guild", "1")).toBe(true);
  });

  it("approve swaps the waiting role for the verified role and closes the card", async () => {
    const storage = memoryStorage();
    const service = new NewAccountReviewService(config, storage, quiet, () => NOW);
    const f = fakeGuild();
    const member = f.addMember("1", 1);
    await service.holdJoin(f.guild, member);
    expect(await service.approve(f.guild, "1", "staff", VERIFIED)).toBe("approved");
    expect([...member.roles]).toEqual([VERIFIED]);
    expect(service.isHeld("guild", "1")).toBe(false);
    expect(storage.rows.size).toBe(0);
    expect(f.edits[0]!.text).toContain("Approved by");
    expect(await service.approve(f.guild, "1", "staff", VERIFIED)).toBe("not-held");
  });

  it("approve leaves a member still on Discord's rules screen to get the verified role when they accept", async () => {
    const service = new NewAccountReviewService(config, memoryStorage(), quiet, () => NOW);
    const f = fakeGuild();
    const member = f.addMember("1", 1, { pending: true });
    await service.holdJoin(f.guild, member);
    expect(await service.approve(f.guild, "1", "staff", VERIFIED)).toBe("approved");
    expect(member.roles.size).toBe(0);
  });

  it("a refused role change keeps the hold so approve can be pressed again", async () => {
    const service = new NewAccountReviewService(config, memoryStorage(), quiet, () => NOW);
    const f = fakeGuild();
    const member = f.addMember("1", 1);
    await service.holdJoin(f.guild, member);
    member.removeRole = () => Promise.reject(new Error("Missing Permissions"));
    expect(await service.approve(f.guild, "1", "staff", VERIFIED)).toBe("failed");
    expect(service.isHeld("guild", "1")).toBe(true);
    expect(f.edits).toHaveLength(0);
  });

  it("kick removes the member, and a second press at the same time sees it already reviewed", async () => {
    const service = new NewAccountReviewService(config, memoryStorage(), quiet, () => NOW);
    const f = fakeGuild();
    const member = f.addMember("1", 1);
    await service.holdJoin(f.guild, member);
    const [kick, approve] = await Promise.all([service.kick(f.guild, "1", "staff"), service.approve(f.guild, "1", "other", VERIFIED)]);
    expect(kick).toBe("kicked");
    expect(approve).toBe("not-held");
    expect(member.kicked).toBe(true);
    expect(f.edits[0]!.text).toContain("Kicked by");
  });

  it("refuses to kick a member above the bot, keeping the hold", async () => {
    const service = new NewAccountReviewService(config, memoryStorage(), quiet, () => NOW);
    const f = fakeGuild();
    await service.holdJoin(f.guild, f.addMember("1", 1, { kickable: false }));
    expect(await service.kick(f.guild, "1", "staff")).toBe("not-kickable");
    expect(service.isHeld("guild", "1")).toBe(true);
  });

  it("closes the hold when the member leaves, or is gone by the time staff press a button", async () => {
    const service = new NewAccountReviewService(config, memoryStorage(), quiet, () => NOW);
    const f = fakeGuild();
    await service.holdJoin(f.guild, f.addMember("1", 1));
    await service.holdJoin(f.guild, f.addMember("2", 1));
    await service.memberLeft(f.guild, "1");
    expect(service.isHeld("guild", "1")).toBe(false);
    expect(f.edits[0]!.text).toContain("Left the server");
    f.members.delete("2");
    expect(await service.approve(f.guild, "2", "staff", VERIFIED)).toBe("left");
    expect(service.isHeld("guild", "2")).toBe(false);
  });

  it("keeps holds across a restart and closes the old card when the member joins again", async () => {
    const storage = memoryStorage([{ guildId: "guild", userId: "1", username: "user1", heldAt: new Date(NOW - DAY), accountCreatedAt: new Date(NOW - 2 * DAY), reviewChannelId: config.reviewChannelId, reviewMessageId: "old-card" }]);
    const service = new NewAccountReviewService(config, storage, quiet, () => NOW);
    await service.initialize();
    expect(service.isHeld("guild", "1")).toBe(true);
    const f = fakeGuild();
    await service.holdJoin(f.guild, f.addMember("1", 2));
    expect(f.edits).toEqual([expect.objectContaining({ messageId: "old-card" })]);
    expect(storage.rows.get("guild:1")!.reviewMessageId).toBe("card-1");
  });
});

describe("new account review translations (#80)", () => {
  it("translates every line of the held member's DM", async () => {
    const { translate } = await import("../../../../src/shared/i18n/botPhrases.js");
    const english = String(buildHeldDm("Crimson Skies", 7).content);
    const german = translate("de", english);
    expect(german).toContain("Crimson Skies");
    english.split("\n").forEach((line, index) => expect(german.split("\n")[index]).not.toBe(line));
  });
});
