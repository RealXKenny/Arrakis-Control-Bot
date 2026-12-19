import type { Client } from "discord.js";
import { describe, expect, it, vi } from "vitest";
import { parseReminderFeed, type DashboardReminder } from "../../../../src/infrastructure/http/dashboard/DashboardReminderClient.js";
import { MemberLanguages } from "../../../../src/modules/community/language/MemberLanguages.js";
import { DashboardReminderService, eventReminderComponents, formatAdventReminder, formatBountyNotice, formatDashboardReminder, formatEventPayout, formatInboxDigest, formatMarketAlert, formatUpkeepAlert } from "../../../../src/modules/community/reminders/DashboardReminderService.js";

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

  it("carries a Turn off button, labelled in the member's language", async () => {
    const [alert] = parseReminderFeed({ ok: true, apiVersion: "1", items: [upkeepItem({})] }, origin);
    const { client, dm } = fakeClient();
    (client as unknown as { memberLanguages: unknown }).memberLanguages = new MemberLanguages(null);
    (client as unknown as { memberLanguages: MemberLanguages }).memberLanguages.remember(member, "de");
    await new DashboardReminderService(client, { fetchDue: () => Promise.resolve([alert]) }, storage(), { warn: vi.fn(), error: vi.fn() }).run();
    const rows = dm.mock.calls[0][0].components.map((row: { toJSON?: () => unknown }) => (row.toJSON ? row.toJSON() : row));
    expect(rows).toHaveLength(1);
    expect(rows[0].components[0]).toMatchObject({ custom_id: "upkeep-alerts:off", label: "Unterhalts-DMs ausschalten" });
  });

  it("adds a Notification settings button to every DM when /notify can reach the dashboard (#85)", async () => {
    const [alert] = parseReminderFeed({ ok: true, apiVersion: "1", items: [upkeepItem({})] }, origin);
    const { client, dm } = fakeClient();
    (client as unknown as { memberLanguages: unknown }).memberLanguages = new MemberLanguages(null);
    (client as unknown as { memberLanguages: MemberLanguages }).memberLanguages.remember(member, "de");
    (client as unknown as { dashboardDmSettings: unknown }).dashboardDmSettings = {};
    await new DashboardReminderService(client, { fetchDue: () => Promise.resolve([alert]) }, storage(), { warn: vi.fn(), error: vi.fn() }).run();
    const rows = dm.mock.calls[0][0].components.map((row: { toJSON?: () => unknown }) => (row.toJSON ? row.toJSON() : row));
    expect(rows).toHaveLength(2);
    expect(rows[1].components[0]).toMatchObject({ custom_id: "notify:open", label: "Benachrichtigungseinstellungen" });
  });
});

const marketItem = (market: Record<string, unknown>, overrides: Record<string, unknown> = {}) => ({
  ...item({ id: "market-price:abc:w:below:1", kind: "market-price", url: `${origin}/market/planner` }),
  title: "Spice Melange is at or below your alert price",
  text: "Lowest asking price: 90 Solari (your alert: 100 Solari).",
  ...overrides,
  market: { item: "Spice Melange", grade: null, condition: "below", lowest: "9000", threshold: "12500", ...market },
});

describe("market price alert DMs", () => {
  it("keeps only well-formed price alerts sent to one member by DM", () => {
    const parsed = parseReminderFeed({
      ok: true,
      apiVersion: "1",
      items: [
        marketItem({}),
        marketItem({ condition: "above", grade: 3 }, { id: "high" }),
        marketItem({ lowest: "-1" }, { id: "bad-price" }),
        marketItem({ condition: "sideways" }, { id: "bad-condition" }),
        marketItem({}, { id: "channel", delivery: { mode: "channel", channelId: "800000000000000001" } }),
        marketItem({}, { id: "many", recipients: [member, "223456789012345678"] }),
        { ...marketItem({}, { id: "missing" }), market: undefined },
      ],
    }, origin);
    expect(parsed.map((entry) => entry.id)).toEqual(["market-price:abc:w:below:1", "high"]);
    expect(parsed[1].market).toEqual({ item: "Spice Melange", grade: 3, condition: "above", lowest: "9000", threshold: "12500" });
  });

  it("writes the DM from its values, in the server's language", () => {
    const [low, high] = parseReminderFeed({
      ok: true,
      apiVersion: "1",
      items: [marketItem({ item: "Spice *Melange*" }), marketItem({ condition: "above", grade: 3, lowest: "15000" }, { id: "high" })],
    }, origin);
    const english = formatMarketAlert(low);
    expect(english).toContain("**Spice \\*Melange\\* dropped to your alert price**");
    expect(english).toContain("Lowest asking price: 9,000 Solari (your alert: 12,500 Solari).");
    expect(english).toContain(`${origin}/market/planner`);
    expect(formatMarketAlert(high)).toContain("Spice Melange (Grade 3) rose to your alert price");
    const german = formatMarketAlert(low, "de");
    expect(german).toContain("ist auf deinen Alarmpreis gefallen");
    expect(german).toContain("Niedrigster Angebotspreis: 9,000 Solari");
    expect(formatMarketAlert(high, "fr")).toContain("Spice Melange (Qualité 3) est monté à votre prix d'alerte");
  });
});

describe("attendance reward DMs", () => {
  const payoutItem = (payout: Record<string, unknown>, overrides: Record<string, unknown> = {}) => ({
    id: "event-payout:race-night:123456789012345678",
    kind: "event-payout",
    delivery: { mode: "dm", channelId: null },
    recipients: [member],
    title: "Attendance reward: Race night",
    text: "25,000 Solaris were paid into your player bank for attending Race night.",
    url: `${origin}/bank`,
    eventId: "race-night",
    payout: { event: "Race night", amount: "25000", ...payout },
    ...overrides,
  });

  it("keeps only well-formed rewards sent to one member by DM", () => {
    const parsed = parseReminderFeed({
      ok: true,
      apiVersion: "1",
      items: [
        payoutItem({}),
        payoutItem({ amount: "0" }, { id: "zero" }),
        payoutItem({ amount: "-5" }, { id: "negative" }),
        payoutItem({ event: "" }, { id: "no-title" }),
        payoutItem({}, { id: "channel", delivery: { mode: "channel", channelId: "800000000000000001" } }),
        payoutItem({}, { id: "many", recipients: [member, "223456789012345678"] }),
        { ...payoutItem({}, { id: "missing" }), payout: undefined },
      ],
    }, origin);
    expect(parsed.map((entry) => entry.id)).toEqual(["event-payout:race-night:123456789012345678"]);
    expect(parsed[0]).toMatchObject({ eventId: "race-night", payout: { event: "Race night", amount: "25000" } });
  });

  it("writes the DM from its values, in the member's language", () => {
    const [reward] = parseReminderFeed({ ok: true, apiVersion: "1", items: [payoutItem({ event: "Race *night*" })] }, origin);
    const english = formatEventPayout(reward!);
    expect(english).toContain("**Attendance reward for Race \\*night\\***");
    expect(english).toContain("25,000 Solaris were paid into your player bank.");
    expect(english).toContain(`${origin}/bank`);
    expect(formatEventPayout(reward!, "de")).toContain("25,000 Solaris wurden in deine Spielerbank gezahlt.");
    expect(formatEventPayout(reward!, "fr")).toContain("Récompense de participation pour Race \\*night\\*");
  });
});

describe("bounty DMs", () => {
  const bountyItem = (bounty: Record<string, unknown>, overrides: Record<string, unknown> = {}) => ({
    id: "bounty:bt_0123456789abcdef0123456789abcdef:claimed",
    kind: "bounty",
    delivery: { mode: "dm", channelId: null },
    recipients: [member],
    title: "Your bounty on Feyd was collected",
    text: "Feyd was killed.",
    url: `${origin}/pvp?tab=bounties`,
    bounty: { event: "claimed", target: "Feyd", amount: "10000", ...bounty },
    ...overrides,
  });

  it("keeps only well-formed notices sent to one member by DM", () => {
    const parsed = parseReminderFeed({
      ok: true,
      apiVersion: "1",
      items: [
        bountyItem({}),
        bountyItem({ event: "paid" }, { id: "event" }),
        bountyItem({ amount: "0" }, { id: "zero" }),
        bountyItem({ target: "" }, { id: "no-target" }),
        bountyItem({}, { id: "many", recipients: [member, "223456789012345678"] }),
      ],
    }, origin);
    expect(parsed.map((entry) => entry.id)).toEqual(["bounty:bt_0123456789abcdef0123456789abcdef:claimed"]);
    expect(parsed[0]).toMatchObject({ bounty: { event: "claimed", target: "Feyd", amount: "10000" } });
  });

  it("writes the DM from its values, in the member's language", () => {
    const [claimed] = parseReminderFeed({ ok: true, apiVersion: "1", items: [bountyItem({ target: "Feyd*" })] }, origin);
    expect(formatBountyNotice(claimed!)).toContain("**Your bounty on Feyd\\* was collected**");
    expect(formatBountyNotice(claimed!)).toContain("The 10,000 Solaris you put up were paid to the hunter.");
    const [expired] = parseReminderFeed({ ok: true, apiVersion: "1", items: [bountyItem({ event: "expired" })] }, origin);
    expect(formatBountyNotice(expired!, "de")).toContain("Niemand hat es eingelöst, daher gingen die 10,000 Solaris zurück in deine Spielerbank.");
    expect(formatBountyNotice(expired!, "fr")).toContain("Votre prime sur Feyd a expiré");
  });
});

describe("last advent door reminder DMs", () => {
  const adventItem = (advent: Record<string, unknown> = { opensAt: "2026-12-25T05:00:00.000Z" }, overrides: Record<string, unknown> = {}) => ({
    id: `advent:2026:last-door:${member}`, kind: "advent-last-door", delivery: { mode: "dm", channelId: null }, recipients: [member],
    title: "The last advent door opens tonight", text: "", startsAt: null, url: `${origin}/advent`, advent, ...overrides,
  });

  it("keeps only one-member DMs with a valid opening time", () => {
    const parsed = parseReminderFeed({ ok: true, apiVersion: "1", items: [
      adventItem(),
      adventItem({ opensAt: "soon" }, { id: "bad-time" }),
      adventItem(undefined, { id: "many", recipients: [member, "223456789012345678"] }),
      adventItem(undefined, { id: "channel", delivery: { mode: "channel", channelId: "300000000000000001" } }),
    ] }, origin);
    expect(parsed.map((entry) => entry.id)).toEqual([`advent:2026:last-door:${member}`]);
  });

  it("shows the opening time in the member's own clock, in their language", () => {
    const [reminder] = parseReminderFeed({ ok: true, apiVersion: "1", items: [adventItem()] }, origin);
    const english = formatAdventReminder(reminder!);
    expect(english).toContain("**The last advent door opens tonight**");
    expect(english).toContain("Door 25 opens <t:1798174800:R> (<t:1798174800:t> your time).");
    expect(english).toContain(`${origin}/advent`);
    expect(formatAdventReminder(reminder!, "de")).toContain("Türchen 25 öffnet sich <t:1798174800:R>");
  });
});

describe("daily digest DMs (dashboard #114)", () => {
  const upkeepEntry = {
    id: "upkeep-low:abc:11:water:1:low", kind: "upkeep-low", title: "Home: water at 8%", url: `${origin}/upkeep`,
    heldAt: "2026-12-17T06:00:00.000Z", upkeep: { resource: "water", urgent: false, base: "Home", percent: 8, runsOutAt: null },
  };
  const marketEntry = {
    id: "market-price:1", kind: "market-price", title: "Spice is below your alert", url: `${origin}/market`, heldAt: "2026-12-17T07:00:00.000Z",
    market: { item: "Spice Melange", grade: null, condition: "below", lowest: "900", threshold: "1000" },
  };
  const eventEntry = { id: "event-reminder:e", kind: "event-reminder", title: "Community event: Race", url: `${origin}/events#race`, heldAt: "2026-12-17T07:30:00.000Z", eventId: "race" };
  const digestItem = (digest: Record<string, unknown>, overrides: Record<string, unknown> = {}) => ({
    id: `inbox-digest:${member}:2026-12-17`, kind: "inbox-digest", delivery: { mode: "dm", channelId: null }, recipients: [member],
    title: "Your daily Arrakis Control digest", text: "3 alerts", startsAt: null, url: `${origin}/inbox`, digest, ...overrides,
  });

  it("keeps one-member digests and leaves out entries it cannot read, counting them instead", () => {
    const parsed = parseReminderFeed({ ok: true, apiVersion: "1", items: [
      digestItem({ day: "2026-12-17", entries: [upkeepEntry, { ...marketEntry, url: "https://evil.example/" }, { ...upkeepEntry, id: "u2", upkeep: { resource: "water" } }, eventEntry], more: 1 }),
      digestItem({ day: "2026-12-17", entries: [upkeepEntry], more: 0 }, { id: "many", recipients: [member, "223456789012345678"] }),
      digestItem({ day: "2026-12-17", entries: [upkeepEntry], more: 0 }, { id: "channel", delivery: { mode: "channel", channelId: "300000000000000001" } }),
      digestItem({ day: "tomorrow", entries: [], more: 1 }, { id: "bad-day" }),
      digestItem({ day: "2026-12-17", entries: [{ ...eventEntry, kind: "inbox-digest" }], more: 0 }, { id: "nested" }),
    ] }, origin);
    expect(parsed.map((entry) => entry.id)).toEqual([`inbox-digest:${member}:2026-12-17`, "nested"]);
    expect(parsed[0]!.digest).toEqual({ day: "2026-12-17", entries: [upkeepEntry, eventEntry], more: 3 });
    // A digest whose only entry is unreadable still tells the member there was an alert.
    expect(parsed[1]!.digest).toEqual({ day: "2026-12-17", entries: [], more: 1 });
  });

  it("writes one line per held DM in the member's language, then the rest and a link to the inbox", () => {
    const [digest] = parseReminderFeed({ ok: true, apiVersion: "1", items: [digestItem({ day: "2026-12-17", entries: [upkeepEntry, marketEntry, eventEntry], more: 2 })] }, origin);
    const english = formatInboxDigest(digest!);
    expect(english.split("\n")).toEqual([
      "📬 **Your daily digest**",
      "5 alerts since your last digest:",
      "- ⚠️ **Upkeep is low at Home** · <t:1797487200:R>",
      "- 📉 **Spice Melange dropped to your alert price** · <t:1797490800:R>",
      "- 🏁 **Community event: Race** · <t:1797492600:R>",
      "…and 2 more on the dashboard.",
      `-# Open your inbox on the dashboard, or change when this digest arrives under Discord DMs in its settings. ${origin}/inbox`,
    ]);
    const german = formatInboxDigest(digest!, "de");
    expect(german).toContain("**Deine tägliche Zusammenfassung**");
    expect(german).toContain("5 Meldungen seit deiner letzten Zusammenfassung:");
    expect(german).toContain("Unterhalt knapp bei Home");
    expect(german).toContain("…und 2 weitere im Dashboard.");
  });

  it("writes quiet-hour bundles (dashboard #131) under their own heading and keeps unknown sources as digests", () => {
    const parsed = parseReminderFeed({ ok: true, apiVersion: "1", items: [
      digestItem({ day: "2026-12-17", entries: [marketEntry], more: 1, source: "quiet" }, { id: `inbox-quiet:${member}:2026-12-17`, title: "Alerts from your quiet hours" }),
      digestItem({ day: "2026-12-17", entries: [marketEntry], more: 0, source: "weekly" }),
    ] }, origin);
    expect(parsed[0]!.digest).toEqual({ day: "2026-12-17", entries: [marketEntry], more: 1, source: "quiet" });
    expect(parsed[1]!.digest).toEqual({ day: "2026-12-17", entries: [marketEntry], more: 0 });
    const english = formatInboxDigest(parsed[0]!).split("\n");
    expect(english[0]).toBe("🌙 **Alerts from your quiet hours**");
    expect(english[1]).toBe("2 alerts arrived during your quiet hours:");
    expect(english.at(-1)).toBe(`-# Open your inbox on the dashboard, or change your quiet hours in its notification preferences. ${origin}/inbox`);
    const german = formatInboxDigest(parsed[0]!, "de");
    expect(german).toContain("**Meldungen aus deinen Ruhezeiten**");
    expect(german).toContain("2 Meldungen kamen während deiner Ruhezeiten:");
    expect(formatInboxDigest(parsed[1]!)).toContain("**Your daily digest**");
  });

  it("stays within Discord's 2,000 characters by counting lines it cannot fit", () => {
    const long = Array.from({ length: 20 }, (_, index) => ({ ...eventEntry, id: `e${index}`, title: `Community event: ${"x".repeat(200)} ${index}` }));
    const [digest] = parseReminderFeed({ ok: true, apiVersion: "1", items: [digestItem({ day: "2026-12-17", entries: long, more: 0 })] }, origin);
    const text = formatInboxDigest(digest!);
    expect(text.length).toBeLessThanOrEqual(2000);
    expect(text).toMatch(/…and \d+ more on the dashboard\./);
    expect(text).toContain(`${origin}/inbox`);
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

  it("sends market price DMs in the community server's language", async () => {
    const { client, dm } = fakeClient();
    (client as unknown as { guilds: unknown }).guilds = { cache: new Map([["900000000000000001", { preferredLocale: "es-ES" }]]) };
    const [alert] = parseReminderFeed({ ok: true, apiVersion: "1", items: [marketItem({})] }, origin);
    await new DashboardReminderService(client, { fetchDue: () => Promise.resolve([alert]) }, storage(), { warn: vi.fn(), error: vi.fn() }).run();
    expect(dm.mock.calls[0][0].content).toContain("Spice Melange bajó a tu precio de alerta");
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

describe("DMs in each member's language", () => {
  it("prefers the dashboard language, then the member's Discord language, then the server's", async () => {
    const { client, dm } = fakeClient();
    (client as unknown as { guilds: unknown }).guilds = { cache: new Map([["900000000000000001", { preferredLocale: "fr" }]]) };
    const languages = new MemberLanguages(null);
    (client as unknown as { memberLanguages: unknown }).memberLanguages = languages;
    const [alert] = parseReminderFeed({ ok: true, apiVersion: "1", items: [upkeepItem({})] }, origin);

    languages.remember(member, "de");
    await new DashboardReminderService(client, { fetchDue: () => Promise.resolve([alert]) }, storage(), { warn: vi.fn(), error: vi.fn() }).run();
    expect(dm.mock.calls[0][0].content).toContain("Unterhalt knapp bei Home");

    const [picked] = parseReminderFeed({ ok: true, apiVersion: "1", items: [{ ...upkeepItem({}, { id: "picked" }), locales: { [member]: "es", "999999999999999999": "de" } }] }, origin);
    expect(picked.locales).toEqual({ [member]: "es" });
    await new DashboardReminderService(client, { fetchDue: () => Promise.resolve([picked]) }, storage(), { warn: vi.fn(), error: vi.fn() }).run();
    expect(dm.mock.calls[1][0].content).not.toContain("Unterhalt");
    expect(dm.mock.calls[1][0].content).not.toContain("Upkeep is low");
  });

  it("remembers locales without writing unchanged ones again", async () => {
    const save = vi.fn().mockResolvedValue(undefined);
    const languages = new MemberLanguages({ initialize: vi.fn(), read: vi.fn().mockResolvedValue("pt-BR"), save });
    languages.remember(member, "de");
    languages.remember(member, "de");
    languages.remember("not-a-user", "de");
    languages.remember(member, "<script>");
    expect(save).toHaveBeenCalledTimes(1);
    expect(await languages.languageFor(member)).toBe("de");
    expect(await languages.languageFor("223456789012345678")).toBe("pt-BR");
    expect(await languages.languageFor("323456789012345678", { dashboardLocale: "ja" })).toBe("ja");
  });
});

describe("community event reminder DMs", () => {
  const eventItem = item({
    id: "event-reminder:spice-race:2026-12-20T18:00:00.000Z:60",
    kind: "event-reminder",
    title: "Community event: Spice race",
    url: `${origin}/events#spice-race`,
    eventId: "spice-race",
  });

  it("keeps a valid event ID from the feed and drops a bad one", () => {
    const parsed = parseReminderFeed({ ok: true, apiVersion: "1", items: [eventItem, { ...eventItem, id: "b", eventId: "Bad ID!" }] }, origin);
    expect(parsed[0]!.eventId).toBe("spice-race");
    expect(parsed[1]!.eventId).toBeUndefined();
  });

  it("adds a Leave button that frees the seat, and nothing to other reminders", async () => {
    expect(eventReminderComponents(item())).toEqual([]);
    const row = eventReminderComponents(eventItem)[0]!.toJSON();
    expect(row.components).toEqual(expect.arrayContaining([
      expect.objectContaining({ custom_id: "event-rsvp:leave:spice-race" }),
      expect.objectContaining({ url: `${origin}/events#spice-race` }),
    ]));
    const { client, dm } = fakeClient();
    await new DashboardReminderService(client, { fetchDue: () => Promise.resolve([eventItem]) }, storage(), { warn: vi.fn(), error: vi.fn() }).run();
    expect(dm.mock.calls[0][0].components).toHaveLength(1);
  });
});
