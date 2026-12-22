import { Collection, MessageFlags, type Client, type Guild, type GuildMember, type Message } from "discord.js";
import { describe, expect, it, vi } from "vitest";
import type { LevelProfile, LevelStorage } from "../../../../src/infrastructure/database/leveling/LevelRepository.js";
import { AchievementRewardsRefusedError } from "../../../../src/infrastructure/http/dashboard/DashboardAchievementsClient.js";
import { activityMultiplier, LevelingService } from "../../../../src/modules/community/leveling/LevelingService.js";
import { MESSAGE_REPEAT_WINDOW_MS, MESSAGE_XP_COOLDOWN_MS, VOICE_XP_COOLDOWN_MS, messageXp } from "../../../../src/modules/community/leveling/levelProgress.js";

describe("LevelingService", () => {
  it("awards eligible messages and announces a new level without pinging", async () => {
    const profile = createProfile(250);
    const storage = createStorage(profile);
    const send = vi.fn().mockResolvedValue(undefined);
    const service = new LevelingService(createClient(), storage, { announcementChannelId: "announcements", arrakisWanderer: "role" });

    const message = createMessage({ send });
    await service.handleMessage(message);

    expect(storage.awardMessageXp).toHaveBeenCalledWith(
      "guild",
      "user",
      messageXp("The spice must flow."),
      MESSAGE_XP_COOLDOWN_MS,
      expect.stringMatching(/^[a-f0-9]{64}$/),
      MESSAGE_REPEAT_WINDOW_MS,
    );
    expect(send).toHaveBeenCalledWith(expect.objectContaining({
      components: expect.any(Array),
      files: expect.any(Array),
      flags: MessageFlags.IsComponentsV2,
      allowedMentions: { parse: [] },
    }));
    expect(message.member!.roles.add).toHaveBeenCalledWith(expect.objectContaining({ name: "Arrakis Wanderer" }), "Reached community level 1");
  });

  it("does not announce ordinary awards or count bots and tiny messages", async () => {
    const storage = createStorage(createProfile(30));
    const send = vi.fn().mockResolvedValue(undefined);
    const service = new LevelingService(createClient(), storage);

    await service.handleMessage(createMessage({ send }));
    await service.handleMessage(createMessage({ send, bot: true }));
    await service.handleMessage(createMessage({ send, content: "hi" }));

    expect(storage.awardMessageXp).toHaveBeenCalledOnce();
    expect(send).not.toHaveBeenCalled();
    expect(storage.claimAchievements).not.toHaveBeenCalled();
  });

  it("skips database work for a member still inside the message XP cooldown", async () => {
    const storage = createStorage(createProfile(0));
    const service = new LevelingService(createClient(), storage);
    await service.handleMessage(createMessage({ send: vi.fn() }));
    await service.handleMessage(createMessage({ send: vi.fn(), content: "A different message entirely." }));
    expect(storage.awardMessageXp).toHaveBeenCalledOnce();
  });

  it("announces a newly claimed achievement once in the configured channel", async () => {
    const storage = createStorage({ ...createProfile(100), messageCount: 100 });
    storage.claimAchievements.mockResolvedValue(["message-king-of-spam-bronze"]);
    const send = vi.fn().mockResolvedValue(undefined);
    const service = new LevelingService(createClient(), storage, { announcementChannelId: "announcements" });

    await service.handleMessage(createMessage({ send }));

    expect(storage.claimAchievements).toHaveBeenCalledWith("guild", "user", ["message-king-of-spam-bronze"]);
    expect(send).toHaveBeenCalledOnce();
    expect(send.mock.calls[0]?.[0].files[0].name).toBe("arrakis-achievement-message.png");
  });

  it("reports every unlocked achievement to the dashboard and shows the paid reward", async () => {
    const storage = createStorage({ ...createProfile(100), messageCount: 100 });
    storage.claimAchievements.mockResolvedValue(["message-king-of-spam-bronze"]);
    storage.achievementIds.mockResolvedValue(["level-kwisatz-bronze", "message-king-of-spam-bronze"]);
    const report = vi.fn().mockResolvedValue({ rewards: [{ id: "message-king-of-spam-bronze", state: "paid", amount: "10000" }], url: null });
    const send = vi.fn().mockResolvedValue(undefined);
    const service = new LevelingService(createClient(), storage, { announcementChannelId: "announcements" }, undefined, { report });

    await service.handleMessage(createMessage({ send }));

    expect(report).toHaveBeenCalledWith({ userId: "user", guildId: "guild", unlocked: ["level-kwisatz-bronze", "message-king-of-spam-bronze"] });
    expect(JSON.stringify(send.mock.calls[0]?.[0].components)).toContain("10,000 Solaris paid into their player bank");
  });

  it("still announces when the dashboard cannot pay, and stays quiet for an older dashboard", async () => {
    const storage = createStorage({ ...createProfile(100), messageCount: 100 });
    storage.claimAchievements.mockResolvedValue(["message-king-of-spam-bronze"]);
    const reportError = vi.fn();
    const report = vi.fn().mockRejectedValueOnce(new AchievementRewardsRefusedError("unsupported")).mockRejectedValueOnce(new Error("down"));
    const send = vi.fn().mockResolvedValue(undefined);
    const service = new LevelingService(createClient(), storage, { announcementChannelId: "announcements" }, reportError, { report });

    await service.handleMessage(createMessage({ send }));
    expect(send).toHaveBeenCalledOnce();
    expect(JSON.stringify(send.mock.calls[0]?.[0].components)).not.toContain("Solaris");
    expect(reportError).not.toHaveBeenCalled();

    await new LevelingService(createClient(), storage, { announcementChannelId: "announcements" }, reportError, { report }).handleMessage(createMessage({ send }));
    expect(send).toHaveBeenCalledTimes(2);
    expect(reportError).toHaveBeenCalledOnce();
  });

  it("does not report to the dashboard when nothing new unlocked", async () => {
    const storage = createStorage(createProfile(250));
    const report = vi.fn();
    const service = new LevelingService(createClient(), storage, { announcementChannelId: "announcements" }, undefined, { report });
    await service.handleMessage(createMessage({ send: vi.fn().mockResolvedValue(undefined) }));
    expect(report).not.toHaveBeenCalled();
  });

  it("reads a member's profile and recorded achievement unlocks", async () => {
    const storage = createStorage(createProfile(250));
    storage.achievementIds.mockResolvedValue(["message-king-of-spam-bronze"]);
    const service = new LevelingService(createClient(), storage);
    await expect(service.achievements("guild", "user")).resolves.toMatchObject({
      profile: { userId: "user", xp: 0 }, unlockedIds: ["message-king-of-spam-bronze"],
    });
    expect(storage.profile).toHaveBeenCalledWith("guild", "user");
    expect(storage.achievementIds).toHaveBeenCalledWith("guild", "user");
  });

  it("stacks booster and active-event bonuses multiplicatively", () => {
    const now = Date.now();
    const event = { guildId: "guild", startsAt: new Date(now - 1_000), endsAt: new Date(now + 60_000), createdBy: "admin" };
    expect(activityMultiplier({ premiumSince: null } as GuildMember, event, now)).toBe(2);
    expect(activityMultiplier({ premiumSince: new Date() } as GuildMember, event, now)).toBe(4);
    expect(activityMultiplier({ premiumSince: new Date() } as GuildMember, null, now)).toBe(2);
  });

  it("awards voice XP only in active human conversations", async () => {
    const storage = createStorage(createProfile(250));
    const activeEvent = { guildId: "guild", startsAt: new Date(Date.now() - 1_000), endsAt: new Date(Date.now() + 60_000), createdBy: "admin" };
    storage.upcomingEvent.mockResolvedValue(activeEvent);
    const first = createVoiceMember("first", true);
    const second = createVoiceMember("second", false);
    const send = vi.fn().mockResolvedValue(undefined);
    const guild = {
      id: "guild",
      afkChannelId: "afk",
      channels: { cache: new Map([
        ["voice", { id: "voice", isVoiceBased: () => true, members: new Map([[first.id, first], [second.id, second]]) }],
        ["announcements", { id: "announcements", isVoiceBased: () => false, isSendable: () => true, send }],
      ]) },
    };
    first.guild = guild as unknown as Guild;
    second.guild = guild as unknown as Guild;
    const service = new LevelingService({ guilds: { cache: new Map([["guild", guild]]) } } as unknown as Client, storage, { announcementChannelId: "announcements" });

    await service.awardVoiceActivity();

    expect(storage.awardVoiceXp).toHaveBeenNthCalledWith(1, "guild", "first", 60, VOICE_XP_COOLDOWN_MS);
    expect(storage.awardVoiceXp).toHaveBeenNthCalledWith(2, "guild", "second", 30, VOICE_XP_COOLDOWN_MS);
    expect(send).toHaveBeenCalledTimes(2);
  });

  it.each(["selfMute", "serverMute"] as const)("gives no voice XP to a %s member or their only company (#125)", async (flag) => {
    const storage = { ...createStorage(null), awardVoiceXp: vi.fn(() => Promise.resolve(null)) };
    const idle = createVoiceMember("idle", false);
    Object.assign(idle.voice, { [flag]: true });
    const channel = { id: "voice", isVoiceBased: () => true, members: new Collection([["idle", idle], ["talker", createVoiceMember("talker", false)]]) };
    const guild = { id: "guild", afkChannelId: null, roles: { cache: new Collection() }, channels: { cache: new Collection([["voice", channel]]) } };
    const service = new LevelingService({ guilds: { cache: new Map([["guild", guild]]) } } as unknown as Client, storage, {});

    await service.awardVoiceActivity();

    expect(storage.awardVoiceXp).not.toHaveBeenCalled();
  });

  it("reports role readiness from environment-configured IDs", () => {
    const guild = {
      roles: { cache: new Collection([["wanderer", { id: "wanderer", name: "Arrakis Wanderer", editable: true }]]) },
    } as unknown as Guild;
    const service = new LevelingService(createClient(), createStorage(null), { arrakisWanderer: "wanderer" });

    expect(service.roleStatus(guild)[0]).toMatchObject({ name: "Arrakis Wanderer", configured: true, present: true, manageable: true });
    expect(service.roleStatus(guild)[1]).toMatchObject({ name: "Sietch Dweller", configured: false, present: false });
  });
});

function createProfile(xp: number): LevelProfile {
  return { guildId: "guild", userId: "user", xp, messageCount: 1, voiceMinutes: 0, lastAwardedAt: new Date(), rank: null };
}

function createStorage(result: LevelProfile | null): LevelStorage & {
  awardMessageXp: ReturnType<typeof vi.fn>;
  awardVoiceXp: ReturnType<typeof vi.fn>;
  claimAchievements: ReturnType<typeof vi.fn>;
  achievementIds: ReturnType<typeof vi.fn>;
  upcomingEvent: ReturnType<typeof vi.fn>;
} {
  return {
    initialize: vi.fn().mockResolvedValue(undefined),
    awardMessageXp: vi.fn().mockResolvedValue(result),
    awardVoiceXp: vi.fn().mockResolvedValue(result),
    profile: vi.fn().mockResolvedValue(createProfile(0)),
    leaderboard: vi.fn().mockResolvedValue([]),
    claimAchievements: vi.fn().mockResolvedValue([]),
    secretFinders: vi.fn(() => Promise.resolve(new Map())),
    cardTheme: vi.fn(() => Promise.resolve(null)),
    setCardTheme: vi.fn(() => Promise.resolve()),
    achievementIds: vi.fn().mockResolvedValue([]),
    scheduleEvent: vi.fn(),
    upcomingEvent: vi.fn().mockResolvedValue(null),
    stopEvent: vi.fn().mockResolvedValue(false),
  };
}

function createMessage(options: { send: ReturnType<typeof vi.fn>; bot?: boolean; content?: string }): Message {
  const announcementChannel = { isSendable: () => true, send: options.send };
  const guild = {
    id: "guild",
    roles: { cache: new Collection([["role", { id: "role", name: "Arrakis Wanderer", editable: true }]]) },
    channels: { cache: new Collection([["announcements", announcementChannel]]) },
  };
  const user = { id: "user", bot: options.bot ?? false, username: "Paul_Atreides", displayAvatarURL: () => "invalid-avatar" };
  return {
    guildId: "guild",
    guild,
    author: user,
    member: { displayName: "Paul *Atreides*", user, guild, premiumSince: null, roles: { cache: new Map(), remove: vi.fn(), add: vi.fn() } },
    webhookId: null,
    system: false,
    content: options.content ?? "The spice must flow.",
    attachments: new Collection(),
    reference: null,
  } as unknown as Message;
}

function createClient(): Client {
  return { guilds: { cache: new Map() } } as unknown as Client;
}

function createVoiceMember(id: string, booster: boolean): GuildMember {
  const guild = { id: "guild", roles: { cache: new Collection() } };
  return {
    id,
    displayName: id,
    user: { bot: false, username: id, displayAvatarURL: () => "invalid-avatar" },
    guild,
    premiumSince: booster ? new Date() : null,
    voice: { selfDeaf: false, serverDeaf: false, suppress: false },
    roles: { cache: new Map(), remove: vi.fn(), add: vi.fn() },
  } as unknown as GuildMember;
}
