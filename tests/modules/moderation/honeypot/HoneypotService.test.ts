import { afterEach, describe, expect, it, vi } from "vitest";
import type { Client, Message } from "discord.js";
import { HoneypotService } from "../../../../src/modules/moderation/honeypot/HoneypotService.js";
import type { HoneypotConfig } from "../../../../src/infrastructure/config/honeypot.js";
import type { HoneypotStorage } from "../../../../src/infrastructure/database/honeypot/HoneypotRepository.js";

vi.mock("../../../../src/client/logger.js", () => ({ createLogger: () => ({ error: vi.fn(), warn: vi.fn(), debug: vi.fn(), info: vi.fn() }) }));
const scheduleRefresh = vi.hoisted(() => vi.fn());
vi.mock("../../../../src/modules/moderation/honeypot/honeypotPanel.js", () => ({ scheduleHoneypotPanelRefresh: scheduleRefresh }));

const config: HoneypotConfig = { guildId: "123456789012345678", channelId: "223456789012345678", logChannelId: "323456789012345678", action: "softban", timeoutMinutes: 1440, deleteMessageMinutes: 60, timeoutFirst: false, dmMember: true, forwardMessage: false, renameHours: 0 };
function fixture(overrides: Partial<HoneypotConfig> = {}, storage?: HoneypotStorage) {
  const order: string[] = [];
  const track = (name: string) => vi.fn().mockImplementation(() => { order.push(name); return Promise.resolve(undefined); });
  const removeBan = track("unban");
  const member = {
    id: "423456789012345678", joinedTimestamp: 1_700_000_000_000, roles: { cache: new Map<string, unknown>() }, permissions: { any: vi.fn().mockReturnValue(false) },
    bannable: true, moderatable: true, communicationDisabledUntilTimestamp: null as number | null,
    ban: track("ban"), timeout: track("timeout"), send: track("dm"), guild: { bans: { remove: removeBan } },
  };
  const fetchMember = vi.fn().mockResolvedValue(member);
  const send = vi.fn().mockResolvedValue(undefined);
  const channel = { guildId: config.guildId, isSendable: () => true, send };
  const fetchChannel = vi.fn().mockResolvedValue(channel);
  const message = {
    id: "523456789012345678", url: "https://discord.com/channels/1/2/3", guildId: config.guildId, channelId: config.channelId,
    guild: { name: "Arrakis", ownerId: "623456789012345678", members: { fetch: fetchMember } },
    author: { id: member.id, bot: false }, webhookId: null as string | null, system: false, interactionMetadata: null as unknown,
    delete: track("delete"), forward: track("forward"),
  };
  const service = new HoneypotService({ user: { id: "bot" }, channels: { fetch: fetchChannel } } as unknown as Client, { ...config, ...overrides }, storage);
  const handle = () => service.handleMessage(message as unknown as Message);
  const logText = () => JSON.stringify(send.mock.calls.at(-1)?.[0] ?? null);
  return { service, message, member, channel, fetchMember, fetchChannel, send, handle, order, removeBan, logText };
}

afterEach(() => { vi.unstubAllEnvs(); scheduleRefresh.mockClear(); });
describe("honeypot moderation", () => {
  it("softbans by default: DMs first, bans with a one-hour purge, lifts the ban, and logs without pings", async () => {
    const f = fixture();
    await f.handle();
    expect(f.fetchMember).toHaveBeenCalledWith({ user: f.member.id, force: true });
    expect(f.order).toEqual(["dm", "ban", "unban"]);
    expect(f.member.ban).toHaveBeenCalledWith({ reason: expect.stringContaining(f.message.id), deleteMessageSeconds: 3600 });
    expect(f.removeBan).toHaveBeenCalledWith(f.member.id, expect.any(String));
    expect(f.message.delete).not.toHaveBeenCalled();
    expect(f.send).toHaveBeenCalledWith(expect.objectContaining({ allowedMentions: { parse: [] } }));
    expect(f.logText()).toContain(`<@${f.member.id}> was kicked for posting in <#${config.channelId}>`);
    expect(f.logText()).not.toContain("honeypot-unban:");
    expect(await f.service.stats()).toMatchObject({ members: "1", softbans: "1", bans: "0" });
    expect(scheduleRefresh).toHaveBeenCalledOnce();
  });
  it("tells the member what happened and how to secure their account, with the reinvite link on kicks", async () => {
    const f = fixture({ reinviteUrl: "https://discord.gg/abc123" });
    await f.handle();
    const dm = JSON.stringify(f.member.send.mock.calls[0][0]);
    expect(dm).toContain("Honeypot triggered"); expect(dm).toContain("You were kicked from **Arrakis**");
    expect(dm).toContain("two-factor authentication"); expect(dm).toContain("https://discord.gg/abc123");
    const banned = fixture({ action: "ban", reinviteUrl: "https://discord.gg/abc123" });
    await banned.handle();
    expect(JSON.stringify(banned.member.send.mock.calls[0][0])).not.toContain("discord.gg");
  });
  it("still acts when the DM fails and notes it in the log", async () => {
    const f = fixture(); f.member.send.mockRejectedValue(new Error("Cannot send messages to this user"));
    await f.handle();
    expect(f.member.ban).toHaveBeenCalledOnce();
    expect(f.logText()).toContain("Could not DM them");
    const quiet = fixture({ dmMember: false }); await quiet.handle();
    expect(quiet.member.send).not.toHaveBeenCalled();
  });
  it("bans with an Unban button when the action is ban", async () => {
    const f = fixture({ action: "ban" });
    await f.handle();
    expect(f.removeBan).not.toHaveBeenCalled();
    expect(f.logText()).toContain("was banned for posting");
    expect(f.logText()).toContain(`honeypot-unban:${f.member.id}`);
  });
  it("reports a softban whose unban failed as still banned, with an Unban button", async () => {
    const f = fixture(); f.removeBan.mockRejectedValue(new Error("Forbidden"));
    await f.handle();
    expect(f.logText()).toContain("still banned");
    expect(f.logText()).toContain("honeypot-unban:");
    expect(await f.service.stats()).toMatchObject({ bans: "1", softbans: "0" });
  });
  it("deletes the message itself when nothing purges it", async () => {
    for (const overrides of [{ action: "timeout" as const }, { action: "log" as const }, { deleteMessageMinutes: 0 }]) {
      const f = fixture(overrides); await f.handle();
      expect(f.message.delete).toHaveBeenCalledOnce();
    }
  });
  it("times out first when asked, before the ban", async () => {
    const f = fixture({ timeoutFirst: true });
    await f.handle();
    expect(f.order).toEqual(["dm", "timeout", "ban", "unban"]);
    expect(f.member.timeout).toHaveBeenCalledWith(3_600_000, expect.any(String));
  });
  it("forwards the message to the log channel before acting when asked", async () => {
    const f = fixture({ forwardMessage: true });
    await f.handle();
    expect(f.message.forward).toHaveBeenCalledWith(f.channel);
    expect(f.order[0]).toBe("forward");
  });
  it("catches members who run another bot's slash command in the trap", async () => {
    const f = fixture();
    Object.assign(f.message, { author: { id: "723456789012345678", bot: true }, webhookId: "723456789012345678", interactionMetadata: { user: { id: f.member.id, bot: false } } });
    await f.handle();
    expect(f.fetchMember).toHaveBeenCalledWith({ user: f.member.id, force: true });
    expect(f.member.ban).toHaveBeenCalledOnce();
    expect(f.message.delete).toHaveBeenCalledOnce();
  });
  it("counts verified non-exempt members once and separates successful from failed actions", async () => {
    const f = fixture({ action: "ban" }); await f.handle(); await f.handle();
    expect(await f.service.stats()).toMatchObject({ members: "1", messages: "1", bans: "1", failed: "0" });
    f.message.id = "923456789012345678"; f.member.ban.mockRejectedValue(new Error("Forbidden"));
    await f.handle();
    expect(await f.service.stats()).toMatchObject({ members: "1", messages: "2", bans: "1", failed: "1" });
    expect(f.message.delete).toHaveBeenCalledOnce();
    expect(f.logText()).toContain("could not ban them");
    const unresolved = fixture(); unresolved.fetchMember.mockResolvedValue(null); await unresolved.handle();
    expect((await unresolved.service.stats()).members).toBe("0");
    expect(unresolved.logText()).toContain("membership could not be loaded");
  });
  it("keeps moderation and logging working when statistics writes fail", async () => {
    const record = vi.fn().mockRejectedValue(new Error("Database unavailable"));
    const f = fixture({}, { persistent: true, initialize: () => Promise.resolve(), record, stats: vi.fn() });
    await f.handle();
    expect(f.member.ban).toHaveBeenCalledOnce();
    expect(f.logText()).toContain("Statistics recording failed");
  });
  it("ignores other channels, guilds, DMs, bots, webhooks and system messages", async () => {
    for (const change of [{ channelId: "other" }, { guildId: "other" }, { guild: null }, { author: { id: "bot2", bot: true } }, { webhookId: "webhook" }, { system: true }]) {
      const f = fixture();
      Object.assign(f.message, change);
      await f.handle();
      expect(f.fetchMember).not.toHaveBeenCalled();
      expect(f.send).not.toHaveBeenCalled();
    }
  });
  it("exempts the owner, configured staff, and moderators, logging it and sending a preview DM", async () => {
    for (const exemption of ["owner", "staff", "permissions"]) {
      const f = fixture();
      if (exemption === "owner") f.message.guild.ownerId = f.member.id;
      if (exemption === "staff") { vi.stubEnv("MODERATOR_ROLE_ID", "723456789012345678"); f.member.roles.cache.set("723456789012345678", {}); }
      if (exemption === "permissions") f.member.permissions.any.mockReturnValue(true);
      await f.handle();
      expect(f.message.delete).not.toHaveBeenCalled();
      expect(f.member.ban).not.toHaveBeenCalled();
      expect(f.logText()).toContain("so nothing was done");
      expect(JSON.stringify(f.member.send.mock.calls[0][0])).toContain("Preview only");
      expect((await f.service.stats()).members).toBe("0");
    }
  });
  it("respects role hierarchy without attempting a ban", async () => {
    const f = fixture(); f.member.bannable = false;
    await f.handle();
    expect(f.member.ban).not.toHaveBeenCalled();
    expect(f.logText()).toContain("Ban Members");
    expect(scheduleRefresh).not.toHaveBeenCalled();
  });
  it("supports timeouts without shortening an existing longer timeout", async () => {
    const f = fixture({ action: "timeout" }); await f.handle();
    expect(f.member.timeout).toHaveBeenCalledWith(86400000, expect.any(String));
    const longer = fixture({ action: "timeout" }); longer.member.communicationDisabledUntilTimestamp = Date.now() + 172800000;
    await longer.handle(); expect(longer.member.timeout).not.toHaveBeenCalled();
    const denied = fixture({ action: "timeout" }); denied.member.moderatable = false;
    await denied.handle(); expect(denied.member.timeout).not.toHaveBeenCalled();
    expect(denied.logText()).toContain("Timeout Members");
  });
  it("supports log mode with message removal and no member sanction", async () => {
    const f = fixture({ action: "log" }); await f.handle();
    expect(f.message.delete).toHaveBeenCalledOnce(); expect(f.member.ban).not.toHaveBeenCalled(); expect(f.member.timeout).not.toHaveBeenCalled();
  });
  it("suppresses duplicate delivery and simultaneous sanctions against the same member", async () => {
    const f = fixture();
    await Promise.all([f.handle(), f.service.handleMessage({ ...f.message, id: "823456789012345678" } as unknown as Message)]);
    await f.handle();
    expect(f.member.ban).toHaveBeenCalledOnce();
  });
  it("handles missing log channels, wrong guilds and send failures safely", async () => {
    for (const mode of ["missing", "wrong-guild", "send-failure"]) {
      const f = fixture();
      if (mode === "missing") f.fetchChannel.mockResolvedValue(null);
      if (mode === "wrong-guild") f.channel.guildId = "other";
      if (mode === "send-failure") f.send.mockRejectedValue(new Error("Forbidden"));
      await expect(f.handle()).resolves.toBeUndefined();
      expect(f.member.ban).toHaveBeenCalledOnce();
      if (mode !== "send-failure") expect(f.send).not.toHaveBeenCalled();
    }
  });
});
