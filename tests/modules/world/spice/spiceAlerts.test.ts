import { MessageFlags, type Client } from "discord.js";
import { postText } from "../../../../src/shared/discord/translateButton.js";
import { countComponents, countDisplayableText, DISCORD_LIMITS } from "../../../../src/shared/discord/discordLimits.js";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { SpiceField, SpiceReading } from "../../../../src/infrastructure/http/dashboard/DashboardSpiceClient.js";
import { buildSpiceAlert, buildSpiceAlertContent, createSpiceAlerter, inQuietHours, liveMapUrl, readQuietHours, readSpiceAlertConfig, safeSpiceAlertConfig, SPICE_ALERT_TOGGLE_ID, SpiceFieldTracker } from "../../../../src/modules/world/spice/spiceAlerts.js";

const roleId = "223456789012345678";
const channelId = "123456789012345678";
const field = (id: string, sector: string | null, size: SpiceField["size"]): SpiceField => ({ id, sector, size });
const reading = (...fields: SpiceField[]): SpiceReading => ({ observedAt: 0, fields });
afterEach(() => vi.unstubAllEnvs());
const textOf = (payload: { content?: string; components?: readonly unknown[] }): string => postText({ content: payload.content ?? "", components: payload.components ?? [] }).join("\n");

describe("spice alert settings", () => {
  it("are off without a role and default to Large fields in the storm channel", () => {
    expect(readSpiceAlertConfig({})).toBeNull();
    const config = readSpiceAlertConfig({ SPICE_ALERT_ROLE_ID: roleId, STORM_CHANNEL_ID: channelId });
    expect(config).toMatchObject({ roleId, channelId });
    expect([...config!.sizes]).toEqual(["large"]);
  });

  it("read their own channel and sizes", () => {
    const config = readSpiceAlertConfig({ SPICE_ALERT_ROLE_ID: roleId, SPICE_ALERT_CHANNEL_ID: "323456789012345678", SPICE_ALERT_SIZES: "Large, medium" });
    expect(config?.channelId).toBe("323456789012345678");
    expect([...config!.sizes].sort()).toEqual(["large", "medium"]);
  });

  it("refuse bad values, and the safe reader turns alerts off instead of throwing", () => {
    expect(() => readSpiceAlertConfig({ SPICE_ALERT_ROLE_ID: "role" })).toThrow("SPICE_ALERT_ROLE_ID");
    expect(() => readSpiceAlertConfig({ SPICE_ALERT_ROLE_ID: roleId })).toThrow("STORM_CHANNEL_ID");
    expect(() => readSpiceAlertConfig({ SPICE_ALERT_ROLE_ID: roleId, STORM_CHANNEL_ID: channelId, SPICE_ALERT_SIZES: "huge" })).toThrow("SPICE_ALERT_SIZES");
    expect(safeSpiceAlertConfig({ SPICE_ALERT_ROLE_ID: roleId, STORM_CHANNEL_ID: channelId, SPICE_ALERT_SIZES: "huge" })).toBeNull();
  });
});

describe("spice alert quiet hours", () => {
  it("read HH:MM-HH:MM in Eastern time, and are off when empty", () => {
    expect(readQuietHours(undefined)).toBeNull();
    expect(readQuietHours("off")).toBeNull();
    expect(readQuietHours("23:00-07:00")).toEqual({ start: 1380, end: 420 });
    expect(readQuietHours(" 1:30 - 6:15 ")).toEqual({ start: 90, end: 375 });
    for (const bad of ["23-7", "25:00-07:00", "07:00-07:00", "night"]) expect(() => readQuietHours(bad)).toThrow("SPICE_ALERT_QUIET_HOURS");
    expect(readSpiceAlertConfig({ SPICE_ALERT_ROLE_ID: roleId, STORM_CHANNEL_ID: channelId, SPICE_ALERT_QUIET_HOURS: "23:00-07:00" })?.quiet).toEqual({ start: 1380, end: 420 });
    expect(safeSpiceAlertConfig({ SPICE_ALERT_ROLE_ID: roleId, STORM_CHANNEL_ID: channelId, SPICE_ALERT_QUIET_HOURS: "late" })).toBeNull();
  });

  it("run past midnight in Eastern time, summer and winter", () => {
    const quiet = { start: 23 * 60, end: 7 * 60 };
    // December: Eastern is UTC-5.
    expect(inQuietHours(quiet, Date.UTC(2026, 11, 15, 3, 59))).toBe(false);
    expect(inQuietHours(quiet, Date.UTC(2026, 11, 15, 4, 0))).toBe(true);
    expect(inQuietHours(quiet, Date.UTC(2026, 11, 15, 11, 59))).toBe(true);
    expect(inQuietHours(quiet, Date.UTC(2026, 11, 15, 12, 0))).toBe(false);
    // July: Eastern is UTC-4.
    expect(inQuietHours(quiet, Date.UTC(2026, 6, 15, 3, 0))).toBe(true);
    expect(inQuietHours(quiet, Date.UTC(2026, 6, 15, 11, 0))).toBe(false);
    expect(inQuietHours({ start: 60, end: 300 }, Date.UTC(2026, 11, 15, 7, 0))).toBe(true);
    expect(inQuietHours(null, Date.UTC(2026, 11, 15, 7, 0))).toBe(false);
  });
});

describe("spice field tracker", () => {
  it("stays quiet on the first reading, then reports only new fields of the alerted sizes", () => {
    const tracker = new SpiceFieldTracker(new Set(["large"]));
    expect(tracker.update(reading(field("1", "D5", "large")), 0)).toEqual([]);
    expect(tracker.update(reading(field("1", "D5", "large"), field("2", "F3", "large"), field("3", "F3", "small"), field("4", "A1", null)), 60_000)).toEqual([field("2", "F3", "large")]);
    expect(tracker.update(reading(field("1", "D5", "large"), field("2", "F3", "large")), 120_000)).toEqual([]);
  });

  it("treats a field that drops out briefly as the same bloom, and one gone for long as new", () => {
    const tracker = new SpiceFieldTracker(new Set(["large"]));
    tracker.update(reading(), 0);
    expect(tracker.update(reading(field("9", "E2", "large")), 1)).toHaveLength(1);
    expect(tracker.update(reading(), 60_000)).toEqual([]);
    expect(tracker.update(reading(field("9", "E2", "large")), 10 * 60_000)).toEqual([]);
    tracker.update(reading(), 11 * 60_000);
    tracker.update(reading(), 50 * 60_000);
    expect(tracker.update(reading(field("9", "E2", "large")), 51 * 60_000)).toHaveLength(1);
  });
});

describe("spice alert message", () => {
  it("names one field and its sector", () => {
    const content = buildSpiceAlertContent(roleId, [field("1", "D5", "large")]);
    expect(content).toContain(`<@&${roleId}>`);
    expect(content).toContain("**New Large spice field in the Deep Desert**: **D5** (1 Large).");
    expect(content).toContain("keep an eye out for sandworms");
  });

  it("groups several fields by sector, richest first", () => {
    const content = buildSpiceAlertContent(roleId, [field("1", "F3", "medium"), field("2", "D5", "large"), field("3", "D5", "large"), field("4", null, "large")]);
    expect(content).toContain("**4 new spice fields in the Deep Desert**: **D5** (2 Large), **F3** (1 Medium), 1 outside the sector grid.");
  });

  it("caps the sector list", () => {
    const fields = ["A1", "A2", "A3", "A4", "A5", "A6", "A7", "A8", "A9", "B1"].map((sector, index) => field(String(index), sector, "large"));
    expect(buildSpiceAlertContent(roleId, fields)).toContain("and 2 more sectors");
  });
});

describe("spice alert card", () => {
  it("pings the role, shows the map and one sector's size and zone", async () => {
    const payload = await buildSpiceAlert(roleId, [field("1", "H2", "large")], 1_765_000_000_000, "https://dashboard.example.com/");
    const text = textOf(payload);
    expect(text).toContain(`-# <@&${roleId}> · Deep Desert spice alert\n## New Large spice field in sector H2`);
    expect(text).toContain("**Sector:** H2 · **Size:** Large · **Zone:** PvP");
    expect(text).toContain("**Spotted:** <t:1765000000:t> (<t:1765000000:R>)");
    const json = JSON.stringify(payload.components);
    expect(json).toContain("attachment://spice-field.png");
    expect(json).toContain("https://dashboard.example.com/map/deep-desert");
    expect(json).toContain("translate-post");
    expect(payload.flags).toBe(MessageFlags.IsComponentsV2);
    const components = (payload.components ?? []).map((component) => (component as { toJSON(): unknown }).toJSON());
    expect(countComponents(components)).toBeLessThanOrEqual(DISCORD_LIMITS.componentCount);
    expect(countDisplayableText(components)).toBeLessThanOrEqual(DISCORD_LIMITS.componentDisplayableText);
  });

  it("lists several sectors richest first with their zones, and skips the picture when no field has a sector", async () => {
    const text = textOf(await buildSpiceAlert(roleId, [field("1", "B3", "medium"), field("2", "D5", "large"), field("3", "D5", "large"), field("4", null, "large")], 0));
    expect(text).toContain("## 4 new spice fields in the Deep Desert");
    expect(text).toContain("- **D5** · 2 Large · PvP zone\n- **B3** · 1 Medium · PvE zone\n- 1 outside the sector grid");
    const unplaced = await buildSpiceAlert(roleId, [field("1", null, "large")], 0);
    expect(unplaced.files).toEqual([]);
    expect(JSON.stringify(unplaced.components)).not.toContain("attachment://");
  });

  it("links the live map only for an HTTPS dashboard", () => {
    expect(liveMapUrl("https://dash.example.com")).toBe("https://dash.example.com/map/deep-desert");
    expect(liveMapUrl("http://dash.example.com")).toBeNull();
    expect(liveMapUrl(undefined)).toBeNull();
    expect(liveMapUrl("not a url")).toBeNull();
  });
});

describe("spice alerter", () => {
  function fakeClient() {
    const send = vi.fn(() => Promise.resolve({}));
    const client = { user: { id: "1" }, channels: { fetch: vi.fn(() => Promise.resolve({ isSendable: () => true, send })) } } as unknown as Client;
    return { client, send };
  }

  it("posts one ping per reading with new rich fields, mentioning only the alert role", async () => {
    const { client, send } = fakeClient();
    const readings = [reading(field("1", "D5", "large")), reading(field("1", "D5", "large"), field("2", "C4", "large")), reading(field("1", "D5", "large"), field("2", "C4", "large"))];
    const alert = createSpiceAlerter(client, { roleId, channelId, sizes: new Set(["large"]) }, () => Promise.resolve(readings.shift()!));
    expect(await alert(0)).toBe(false);
    expect(await alert(120_000)).toBe(true);
    expect(await alert(240_000)).toBe(false);
    expect(send).toHaveBeenCalledTimes(1);
    const [payload] = send.mock.calls[0] as unknown as [{ files: Array<{ name: string }>; allowedMentions: unknown; components: unknown[] }];
    expect(textOf(payload)).toContain("## New Large spice field in sector C4");
    expect(payload.allowedMentions).toEqual({ parse: [], roles: [roleId] });
    expect(payload.files.map((file) => file.name)).toEqual(["spice-field.png"]);
    expect(JSON.stringify(payload.components)).toContain(SPICE_ALERT_TOGGLE_ID);
  });

  it("lets a failed read surface to the caller without posting", async () => {
    const { client, send } = fakeClient();
    const alert = createSpiceAlerter(client, { roleId, channelId, sizes: new Set(["large"]) }, () => Promise.reject(new Error("HTTP 404")));
    await expect(alert(0)).rejects.toThrow("HTTP 404");
    expect(send).not.toHaveBeenCalled();
  });

  it("holds pings during the quiet hours and posts one unpinged summary of them afterwards", async () => {
    const { client, send } = fakeClient();
    const quiet = { start: 23 * 60, end: 7 * 60 };
    const night = Date.UTC(2026, 11, 15, 5, 0); // 00:00 Eastern
    const readings = [
      reading(field("1", "D5", "large")),
      { observedAt: night + 120_000, fields: [field("1", "D5", "large"), field("2", "C4", "large")] },
      { observedAt: night + 240_000, fields: [field("1", "D5", "large"), field("2", "C4", "large"), field("3", "E6", "large"), field("4", "E6", "small")] },
      { observedAt: 0, fields: [field("1", "D5", "large"), field("3", "E6", "large"), field("5", "B2", "large")] },
      { observedAt: 0, fields: [field("1", "D5", "large")] },
    ];
    const alert = createSpiceAlerter(client, { roleId, channelId, sizes: new Set(["large"]), quiet }, () => Promise.resolve(readings.shift()!));
    expect(await alert(night)).toBe(false);
    expect(await alert(night + 120_000)).toBe(false);
    expect(await alert(night + 240_000)).toBe(false);
    expect(send).not.toHaveBeenCalled();
    const morning = Date.UTC(2026, 11, 15, 12, 2); // 07:02 Eastern
    expect(await alert(morning)).toBe(true);
    expect(send).toHaveBeenCalledTimes(2);
    const [summary] = send.mock.calls[0] as unknown as [{ allowedMentions: unknown; components: unknown[]; files: Array<{ name: string }> }];
    expect(textOf(summary)).toContain("## 2 spice fields bloomed overnight");
    expect(textOf(summary)).toContain("quiet hours 23:00–07:00 Eastern");
    expect(textOf(summary)).toMatch(/\*\*C4\*\*[\s\S]*\*\*E6\*\*|\*\*E6\*\*[\s\S]*\*\*C4\*\*/);
    expect(summary.allowedMentions).toEqual({ parse: [] });
    const [ping] = send.mock.calls[1] as unknown as [{ allowedMentions: unknown }];
    expect(textOf(ping as never)).toContain("sector B2");
    expect(ping.allowedMentions).toEqual({ parse: [], roles: [roleId] });
    expect(await alert(morning + 120_000)).toBe(false);
    expect(send).toHaveBeenCalledTimes(2);
  });
});
