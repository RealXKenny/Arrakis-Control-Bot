import { AuditLogEvent } from "discord.js";
import { describe, expect, it, vi } from "vitest";
import { ModerationFeed, moderationEvent } from "../../../../src/modules/moderation/feed/ModerationFeed.js";
import { ModerationEventsRejectedError, ModerationFeedUnsupportedError } from "../../../../src/infrastructure/http/dashboard/DashboardModerationClient.js";

const bot = "100000000000000001";
const target = "200000000000000002";
const staff = "300000000000000003";
const entry = (action: AuditLogEvent, overrides: Record<string, unknown> = {}) => ({
  id: "400000000000000004",
  action,
  targetId: target,
  executorId: staff,
  reason: "Spamming links",
  createdTimestamp: Date.parse("2026-12-08T20:00:00Z"),
  changes: [],
  target: { username: "spammer", globalName: null },
  executor: { username: "mod", globalName: "Mod Name" },
  ...overrides,
});

describe("moderation events from the audit log", () => {
  it("maps bans, kicks and timeouts and ignores everything else", () => {
    expect(moderationEvent(entry(AuditLogEvent.MemberBanAdd), bot)).toMatchObject({ action: "ban", targetId: target, targetName: "spammer", moderatorName: "Mod Name", viaBot: false, reason: "Spamming links" });
    expect(moderationEvent(entry(AuditLogEvent.MemberKick, { executorId: bot }), bot)).toMatchObject({ action: "kick", viaBot: true });
    const until = "2026-12-09T20:00:00.000Z";
    expect(moderationEvent(entry(AuditLogEvent.MemberUpdate, { changes: [{ key: "communication_disabled_until", new: until }] }), bot)).toMatchObject({ action: "timeout", until });
    expect(moderationEvent(entry(AuditLogEvent.MemberUpdate, { changes: [{ key: "communication_disabled_until", old: until }] }), bot)).toMatchObject({ action: "timeout-lifted", until: null });
    expect(moderationEvent(entry(AuditLogEvent.MemberUpdate, { changes: [{ key: "nick", new: "x" }] }), bot)).toBeNull();
    expect(moderationEvent(entry(AuditLogEvent.AutoModerationBlockMessage), bot)).toMatchObject({ action: "automod-block", moderatorId: null, moderatorName: "AutoMod" });
    expect(moderationEvent(entry(AuditLogEvent.ChannelCreate), bot)).toBeNull();
    expect(moderationEvent(entry(AuditLogEvent.MemberBanAdd, { targetId: null }), bot)).toBeNull();
  });

  it("sends queued events in batches and keeps them when the dashboard is down", async () => {
    const send = vi.fn().mockRejectedValueOnce(new Error("down")).mockResolvedValue(undefined);
    const log = { warn: vi.fn(), info: vi.fn() };
    const feed = new ModerationFeed({ send }, (id) => id === "900000000000000009", log);
    expect(feed.record(entry(AuditLogEvent.MemberBanAdd), { id: "800000000000000008" }, bot)).toBeNull();
    feed.record(entry(AuditLogEvent.MemberBanAdd), { id: "900000000000000009" }, bot);
    expect(await feed.flush()).toBe(0);
    expect(feed.pending).toBe(1);
    expect(log.warn).toHaveBeenCalledTimes(1);
    expect(await feed.flush()).toBe(1);
    expect(feed.pending).toBe(0);
    expect(log.info).toHaveBeenCalledTimes(1);
  });

  it("stops when the dashboard has no feed", async () => {
    const feed = new ModerationFeed({ send: vi.fn().mockRejectedValue(new ModerationFeedUnsupportedError()) }, () => true, { warn: vi.fn(), info: vi.fn() });
    feed.record(entry(AuditLogEvent.MemberBanAdd), { id: "900000000000000009" }, bot);
    await feed.flush();
    expect(feed.record(entry(AuditLogEvent.MemberBanAdd), { id: "900000000000000009" }, bot)).toBeNull();
  });
});

describe("warnings in the moderation feed (#53)", () => {
  const guild = "900000000000000009";
  const warning = (id: string) => ({ id, action: "warn" as const, targetId: target, targetName: "spammer", moderatorId: staff, moderatorName: "Mod", viaBot: true, reason: "1 point (1 in 30 days): Spam", until: null, at: "2027-01-10T12:00:00.000Z" });

  it("queues warnings the bot makes itself, for allowed servers only", async () => {
    const send = vi.fn().mockResolvedValue(undefined);
    const feed = new ModerationFeed({ send }, (id) => id === guild, { warn: vi.fn(), info: vi.fn() });
    expect(feed.recordDirect(warning("500000000000000001"), "800000000000000008")).toBeNull();
    expect(feed.recordDirect(warning("500000000000000001"), guild)).toMatchObject({ action: "warn" });
    expect(await feed.flush()).toBe(1);
    expect(send).toHaveBeenCalledWith([expect.objectContaining({ id: "500000000000000001", action: "warn" })]);
  });

  it("drops warnings once an older dashboard refuses them, so bans and timeouts still arrive", async () => {
    const send = vi.fn().mockRejectedValueOnce(new ModerationEventsRejectedError()).mockResolvedValue(undefined);
    const log = { warn: vi.fn(), info: vi.fn() };
    const feed = new ModerationFeed({ send }, () => true, log);
    feed.record(entry(AuditLogEvent.MemberBanAdd), { id: guild }, bot);
    feed.recordDirect(warning("500000000000000001"), guild);
    expect(await feed.flush()).toBe(0);
    expect(log.warn).toHaveBeenCalledWith(expect.stringContaining("older than 2.1.1"));
    expect(feed.pending).toBe(1);
    expect(feed.recordDirect(warning("500000000000000002"), guild)).toBeNull();
    expect(await feed.flush()).toBe(1);
    expect(send).toHaveBeenLastCalledWith([expect.objectContaining({ action: "ban" })]);
  });

  it("keeps retrying a refused batch that holds no warning, like any other failure", async () => {
    const send = vi.fn().mockRejectedValueOnce(new ModerationEventsRejectedError()).mockResolvedValue(undefined);
    const feed = new ModerationFeed({ send }, () => true, { warn: vi.fn(), info: vi.fn() });
    feed.record(entry(AuditLogEvent.MemberKick), { id: guild }, bot);
    expect(await feed.flush()).toBe(0);
    expect(feed.pending).toBe(1);
    expect(await feed.flush()).toBe(1);
  });
});
