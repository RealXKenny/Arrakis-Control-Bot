import type { Client } from "discord.js";
import { describe, expect, it, vi } from "vitest";
import { parseReminderFeed, type DashboardReminder } from "../../../../src/infrastructure/http/dashboard/DashboardReminderClient";
import { DashboardReminderService, formatDashboardReminder, formatUpkeepAlert } from "../../../../src/modules/community/reminders/DashboardReminderService";

const origin = "https://dash.example";
const member = "123456789012345678";
const item = (overrides: Partial<DashboardReminder> = {}): DashboardReminder => ({
  id: "operation-reminder:g:o:2026-12-01T21:00:00.000Z:60",
  kind: "operation-reminder",
  delivery: { mode: "dm", channelId: null },
  recipients: [member],
  title: "Guild operation: Spice run",
  text: "Starts <t:1764622800:F>. Meeting point: Arrakeen gate.",
  url: `${origin}/guild?tab=operations`,
  ...overrides,
});

describe("dashboard reminders feed", () => {
  it("keeps only well-formed items that link back to the configured dashboard", () => {
    const parsed = parseReminderFeed({
      ok: true,
      apiVersion: "1",
      items: [
        item(),
        item({ id: "x", url: "https://evil.example/" }),
        { ...item({ id: "y" }), recipients: ["@everyone"] },
        item({ id: "z", delivery: { mode: "channel", channelId: null } }),
        { ...item({ id: "k" }), kind: "unknown" },
      ],
    }, origin);
    expect(parsed.map((entry) => entry.id)).toEqual([item().id]);
    expect(() => parseReminderFeed({ ok: true, apiVersion: "2", items: [] }, origin)).toThrow();
  });

  it("formats channel posts with mentions of the listed members only", () => {
    const text = formatDashboardReminder(item(), true);
    expect(text).toContain(`<@${member}>`);
    expect(text).toContain("Spice run");
    expect(formatDashboardReminder(item())).not.toContain("<@");
  });
});

const upkeepItem = (upkeep: Record<string, unknown>, overrides: Record<string, unknown> = {}) => ({
  ...item({ id: "upkeep-low:abc:11:water:1:low", kind: "upkeep-low", url: `${origin}/upkeep` }),
  title: "Home: water at 8%",
  text: "Reported water is at or below your 10% alert.",
  upkeep: { resource: "water", urgent: false, base: "Home", percent: 8, runsOutAt: null, ...upkeep },
  ...overrides,
});

describe("low-upkeep DMs", () => {
  it("accepts only DMs with usable values", () => {
    const parsed = parseReminderFeed({
      ok: true,
      apiVersion: "1",
      items: [
        upkeepItem({}),
        upkeepItem({ resource: "generator", runsOutAt: "2026-12-08T20:00:00.000Z", percent: null }, { id: "g" }),
        upkeepItem({ percent: null }, { id: "no-percent" }),
        upkeepItem({ resource: "generator", runsOutAt: "soon" }, { id: "no-time" }),
        upkeepItem({}, { id: "channel", delivery: { mode: "channel", channelId: "800000000000000001" } }),
        { ...upkeepItem({}, { id: "missing" }), upkeep: undefined },
      ],
    }, origin);
    expect(parsed.map((entry) => entry.id)).toEqual(["upkeep-low:abc:11:water:1:low", "g"]);
    expect(parsed[0].upkeep).toEqual({ resource: "water", urgent: false, base: "Home", percent: 8, runsOutAt: null });
  });

  it("writes the DM from its values, in the server's language", () => {
    const [water, generator] = parseReminderFeed({
      ok: true,
      apiVersion: "1",
      items: [upkeepItem({ base: "Home *base*" }), upkeepItem({ resource: "generator", urgent: true, percent: null, runsOutAt: "2026-12-08T20:00:00.000Z" }, { id: "g" })],
    }, origin);
    const english = formatUpkeepAlert(water);
    expect(english).toContain("**Upkeep is low at Home \\*base\\***");
    expect(english).toContain("Water is at 8%.");
    expect(english).toContain(`${origin}/upkeep`);
    expect(formatUpkeepAlert(generator)).toContain(`<t:${Date.parse("2026-12-08T20:00:00.000Z") / 1000}:R>`);
    expect(formatUpkeepAlert(generator)).toContain("Upkeep is critical at Home");
    const german = formatUpkeepAlert(water, "de");
    expect(german).toContain("Unterhalt knapp bei Home");
    expect(german).toContain("Das Wasser steht bei 8 %.");
    expect(german).toContain("Upkeep-Seite");
  });
});

function fakeClient(options: { channelGuild?: string } = {}) {
  const dm = vi.fn().mockResolvedValue(undefined);
  const channelSend = vi.fn().mockResolvedValue(undefined);
  const client = {
    isReady: () => true,
    allowedGuildIds: ["900000000000000001"],
    users: { fetch: vi.fn().mockResolvedValue({ send: dm }) },
    channels: {
      fetch: vi.fn().mockResolvedValue({ guildId: options.channelGuild ?? "900000000000000001", isSendable: () => true, send: channelSend }),
    },
  } as unknown as Client;
  return { client, dm, channelSend };
}

function storage() {
  const sent = new Set<string>();
  return {
    sent,
    initialize: vi.fn(),
    claim: vi.fn((id: string) => Promise.resolve(sent.has(id) ? false : (sent.add(id), true))),
    prune: vi.fn().mockResolvedValue(0),
  };
}

describe("dashboard reminder delivery", () => {
  it("sends each item once by DM, even when the feed repeats it", async () => {
    const { client, dm } = fakeClient();
    const feed = { fetchDue: vi.fn().mockResolvedValue([item()]) };
    const service = new DashboardReminderService(client, feed, storage(), { warn: vi.fn(), error: vi.fn() });
    expect(await service.run()).toBe(1);
    expect(await service.run()).toBe(0);
    expect(dm).toHaveBeenCalledTimes(1);
    expect(dm.mock.calls[0][0]).toMatchObject({ allowedMentions: { parse: [] } });
  });

  it("posts in a channel of a served server and refuses any other channel", async () => {
    const channelItem = item({ id: "poll-opened:g:p", kind: "poll-opened", recipients: [], delivery: { mode: "channel", channelId: "800000000000000001" } });
    const served = fakeClient();
    await new DashboardReminderService(served.client, { fetchDue: () => Promise.resolve([channelItem]) }, storage(), { warn: vi.fn(), error: vi.fn() }).run();
    expect(served.channelSend).toHaveBeenCalledWith(expect.objectContaining({ allowedMentions: { parse: [], users: [] } }));
    const foreign = fakeClient({ channelGuild: "700000000000000001" });
    const warn = vi.fn();
    expect(await new DashboardReminderService(foreign.client, { fetchDue: () => Promise.resolve([channelItem]) }, storage(), { warn, error: vi.fn() }).run()).toBe(0);
    expect(foreign.channelSend).not.toHaveBeenCalled();
    expect(warn).toHaveBeenCalled();
  });

  it("sends low-upkeep DMs in the community server's language", async () => {
    const { client, dm } = fakeClient();
    (client as unknown as { guilds: unknown }).guilds = { cache: new Map([["900000000000000001", { preferredLocale: "fr" }]]) };
    const [alert] = parseReminderFeed({ ok: true, apiVersion: "1", items: [upkeepItem({})] }, origin);
    await new DashboardReminderService(client, { fetchDue: () => Promise.resolve([alert]) }, storage(), { warn: vi.fn(), error: vi.fn() }).run();
    expect(dm.mock.calls[0][0].content).toContain("Entretien faible à Home");
    expect(dm.mock.calls[0][0]).toMatchObject({ allowedMentions: { parse: [] } });
  });

  it("logs a failing feed once instead of every minute", async () => {
    const { client } = fakeClient();
    const error = vi.fn();
    const service = new DashboardReminderService(client, { fetchDue: vi.fn().mockRejectedValue(new Error("down")) }, storage(), { warn: vi.fn(), error });
    for (let index = 0; index < 5; index++) await service.run();
    expect(error).toHaveBeenCalledTimes(1);
  });
});
