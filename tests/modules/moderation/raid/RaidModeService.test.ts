import { describe, expect, it, vi } from "vitest";

import type { HeldMember, NewRaidState, RaidChannel, RaidModeStorage, RaidState } from "../../../../src/infrastructure/database/moderation/RaidModeRepository.js";
import { RaidModeService, type RaidGuildHandle, type RaidMemberHandle } from "../../../../src/modules/moderation/raid/RaidModeService.js";

/** In-memory storage with the same rules as the PostgreSQL one (one state per server, first previous value wins). */
function memoryStorage(): RaidModeStorage & { rows: Map<string, RaidState> } {
  const rows = new Map<string, RaidState>();
  return {
    rows,
    initialize: () => Promise.resolve(),
    loadActive: () => Promise.resolve([...rows.values()].map((state) => structuredClone(state))),
    start: (state: NewRaidState) => {
      if (rows.has(state.guildId)) return Promise.resolve(false);
      rows.set(state.guildId, { ...state, startedAt: new Date(0), invitesPaused: false, statusMessageId: null, channels: [], held: [] });
      return Promise.resolve(true);
    },
    setInvitesPaused: (guildId, paused) => { rows.get(guildId)!.invitesPaused = paused; return Promise.resolve(); },
    setStatusMessage: (guildId, messageId) => { rows.get(guildId)!.statusMessageId = messageId; return Promise.resolve(); },
    addChannel: (guildId, channel: RaidChannel) => {
      const state = rows.get(guildId)!;
      if (!state.channels.some((entry) => entry.channelId === channel.channelId)) state.channels.push(channel);
      return Promise.resolve();
    },
    removeChannel: (guildId, channelId) => { const state = rows.get(guildId)!; state.channels = state.channels.filter((entry) => entry.channelId !== channelId); return Promise.resolve(); },
    addHeld: (guildId, member: HeldMember) => { rows.get(guildId)!.held.push(member); return Promise.resolve(true); },
    removeHeld: (guildId, userId) => {
      const state = rows.get(guildId)!;
      const found = state.held.find((member) => member.userId === userId) ?? null;
      state.held = state.held.filter((member) => member.userId !== userId);
      return Promise.resolve(found);
    },
    end: (guildId) => { rows.delete(guildId); return Promise.resolve(); },
  };
}

function fakeGuild(options: { invitesDisabled?: boolean; refuseChannel?: string } = {}) {
  let invitesDisabled = options.invitesDisabled ?? false;
  const slowmode = new Map<string, number>([["general", 0], ["trade", 10], ["slow", 120]]);
  const members = new Map<string, RaidMemberHandle & { roles: Set<string>; kicked: boolean }>();
  const posts: string[] = [];
  const channel = (id: string) => ({
    id, takesSlowmode: true, slowmode: slowmode.get(id)!, manageable: true,
    setSlowmode: (seconds: number) => {
      if (id === options.refuseChannel) return Promise.reject(new Error("Missing Permissions"));
      slowmode.set(id, seconds);
      return Promise.resolve();
    },
  });
  const guild: RaidGuildHandle = {
    id: "guild",
    invitesDisabled: () => invitesDisabled,
    setInvitesDisabled: (disabled) => { invitesDisabled = disabled; return Promise.resolve(); },
    channels: () => Promise.resolve([...slowmode.keys()].map(channel)),
    channel: (id) => Promise.resolve(slowmode.has(id) ? channel(id) : null),
    member: (id) => Promise.resolve(members.get(id) ?? null),
    postStatus: (_channelId, messageId, payload) => { posts.push(JSON.stringify(payload)); return Promise.resolve(messageId ?? "status-message"); },
  };
  const addMember = (id: string, extra: Partial<RaidMemberHandle> = {}) => {
    const roles = new Set<string>();
    const member = {
      id, bot: false, pending: false, timeoutUntil: null as number | null, moderatable: true, kickable: true, roles, kicked: false,
      hasRole: (roleId: string) => roles.has(roleId),
      addRole: (roleId: string) => { roles.add(roleId); return Promise.resolve(); },
      setTimeoutUntil: (until: Date | null) => { member.timeoutUntil = until ? until.getTime() : null; return Promise.resolve(); },
      kick: () => { member.kicked = true; members.delete(id); return Promise.resolve(); },
      ...extra,
    };
    members.set(id, member);
    return member;
  };
  return { guild, slowmode, addMember, posts, invites: () => invitesDisabled };
}

const log = { info: vi.fn(), warn: vi.fn() };
const startOptions = { startedBy: "mod", slowmodeSeconds: 30, pauseInvites: true, holdJoins: true, reviewChannelId: "review", verifiedRoleId: "verified" };

describe("raid mode (#79)", () => {
  it("turns everything on with one call and puts back exactly what it changed with one call", async () => {
    const storage = memoryStorage();
    const service = new RaidModeService(storage, log, () => 5_000);
    await service.initialize();
    const fake = fakeGuild();
    const started = await service.start(fake.guild, startOptions);
    expect(started).toMatchObject({ kind: "started", slowed: 2, alreadySlow: 1, invites: "paused", holdKind: "role", statusPosted: true });
    expect(Object.fromEntries(fake.slowmode)).toEqual({ general: 30, trade: 30, slow: 120 });
    expect(fake.invites()).toBe(true);
    expect(storage.rows.get("guild")).toMatchObject({ invitesPaused: true, statusMessageId: "status-message", channels: [{ channelId: "general", previousSeconds: 0, appliedSeconds: 30 }, { channelId: "trade", previousSeconds: 10, appliedSeconds: 30 }] });

    const ended = await service.end(fake.guild, "mod", "admit", "verified");
    expect(ended).toMatchObject({ kind: "ended", restored: 2, invites: "reopened" });
    expect(Object.fromEntries(fake.slowmode)).toEqual({ general: 0, trade: 10, slow: 120 });
    expect(fake.invites()).toBe(false);
    expect(storage.rows.size).toBe(0);
    expect(service.status("guild")).toBeNull();
    expect(fake.posts.at(-1)).toContain("Raid mode ended");
  });

  it("refuses a second start and leaves invites alone when staff had already paused them", async () => {
    const service = new RaidModeService(memoryStorage(), log);
    const fake = fakeGuild({ invitesDisabled: true });
    expect(await service.start(fake.guild, startOptions)).toMatchObject({ invites: "already-paused" });
    expect(await service.start(fake.guild, startOptions)).toMatchObject({ kind: "already-on" });
    await service.end(fake.guild, "mod", "admit", "verified");
    expect(fake.invites()).toBe(true);
  });

  it("keeps a slowmode staff changed during the raid and forgets a channel Discord refused", async () => {
    const storage = memoryStorage();
    const service = new RaidModeService(storage, log);
    const fake = fakeGuild({ refuseChannel: "trade" });
    const started = await service.start(fake.guild, startOptions);
    expect(started).toMatchObject({ slowed: 1, failed: ["trade"] });
    expect(storage.rows.get("guild")!.channels.map((channel) => channel.channelId)).toEqual(["general"]);
    fake.slowmode.set("general", 300);
    const ended = await service.end(fake.guild, "mod", "admit", "verified");
    expect(ended).toMatchObject({ restored: 0, keptByStaff: ["general"] });
    expect(fake.slowmode.get("general")).toBe(300);
  });

  it("holds new members without the verified role and lets them in when it ends", async () => {
    const service = new RaidModeService(memoryStorage(), log, () => 5_000);
    const fake = fakeGuild();
    await service.start(fake.guild, startOptions);
    const raider = fake.addMember("raider");
    const friend = fake.addMember("friend");
    expect(await service.holdJoin(fake.guild, raider, "verified")).toBe(true);
    expect(await service.holdJoin(fake.guild, friend, "verified")).toBe(true);
    expect(service.isHeld("guild", "raider")).toBe(true);
    expect(await service.admit(fake.guild, "friend", "verified")).toBe("admitted");
    expect(friend.roles.has("verified")).toBe(true);
    expect(service.isHeld("guild", "friend")).toBe(false);
    expect(await service.admit(fake.guild, "nobody", "verified")).toBe("not-held");
    const ended = await service.end(fake.guild, "mod", "kick", "verified");
    expect(ended).toMatchObject({ kicked: 1, admitted: 0 });
    expect(raider.kicked).toBe(true);
    expect(raider.roles.has("verified")).toBe(false);
  });

  it("times held members out when there is no verified role, and lifts only its own timeout", async () => {
    const service = new RaidModeService(memoryStorage(), log, () => 5_000);
    const fake = fakeGuild();
    await service.start(fake.guild, { ...startOptions, verifiedRoleId: undefined });
    const first = fake.addMember("first");
    const second = fake.addMember("second");
    await service.holdJoin(fake.guild, first, undefined);
    await service.holdJoin(fake.guild, second, undefined);
    expect(first.timeoutUntil).toBe(5_000 + 7 * 24 * 60 * 60 * 1_000);
    second.timeoutUntil = 99_999_999_999; // staff gave a timeout of their own in the meantime
    await service.end(fake.guild, "mod", "admit", undefined);
    expect(first.timeoutUntil).toBeNull();
    expect(second.timeoutUntil).toBe(99_999_999_999);
  });

  it("does not hold bots, or anyone once raid mode is ending or does not hold joins", async () => {
    const service = new RaidModeService(memoryStorage(), log);
    const fake = fakeGuild();
    const bot = fake.addMember("bot", { bot: true });
    expect(await service.holdJoin(fake.guild, fake.addMember("early"), "verified")).toBe(false);
    await service.start(fake.guild, { ...startOptions, holdJoins: false });
    expect(await service.holdJoin(fake.guild, fake.addMember("member"), "verified")).toBe(false);
    await service.end(fake.guild, "mod", "admit", "verified");
    await service.start(fake.guild, startOptions);
    expect(await service.holdJoin(fake.guild, bot, "verified")).toBe(false);
  });

  it("picks raid mode up again after a restart and can still end it", async () => {
    const storage = memoryStorage();
    const fake = fakeGuild();
    const before = new RaidModeService(storage, log);
    await before.start(fake.guild, startOptions);
    await before.holdJoin(fake.guild, fake.addMember("held"), "verified");
    const after = new RaidModeService(storage, log);
    await after.initialize();
    expect(after.isHeld("guild", "held")).toBe(true);
    expect(await after.end(fake.guild, "mod", "admit", "verified")).toMatchObject({ restored: 2, admitted: 1, invites: "reopened" });
  });

  it("runs a start and an end for one server one after the other", async () => {
    const service = new RaidModeService(memoryStorage(), log);
    const fake = fakeGuild();
    const [started, ended] = await Promise.all([service.start(fake.guild, startOptions), service.end(fake.guild, "mod", "admit", "verified")]);
    expect(started.kind).toBe("started");
    expect(ended.kind).toBe("ended");
    expect(fake.slowmode.get("general")).toBe(0);
  });
});
