import { Collection, type Client, type MessageCreateOptions } from "discord.js";
import { describe, expect, it, vi } from "vitest";

import type { LiveServerConfig } from "../../../../src/infrastructure/http/dashboard/DashboardServerConfigClient.js";
import { loadServerSettingsPanelConfig } from "../../../../src/infrastructure/config/communityPanels.js";
import { DEFAULT_REBOOT_SCHEDULE } from "../../../../src/modules/world/reboots/rebootSchedule.js";
import { buildServerSettingsPanel, ensureServerSettingsPanel, rateLines, rebootTime, serverSettingsSections, serverSettingsTextLength } from "../../../../src/modules/server/information/serverSettingsPanel.js";
import { DISCORD_LIMITS, countComponents } from "../../../../src/shared/discord/discordLimits.js";
import { createPanelStorage } from "../../../helpers/panelStorage.js";

vi.mock("../../../../src/shared/discord/imageFactory.js", () => ({
  createPanelBanner: () => ({ attachment: Buffer.from("banner"), name: "banner.png" }),
}));

const setting = (id: string, label: string, value: string, defaultValue: string, category = "Rates") => ({ id, label, category, value, defaultValue, changed: value !== defaultValue });

const live = (overrides: Partial<LiveServerConfig> = {}): LiveServerConfig => ({
  clientGame: null,
  clientEngine: null,
  server: [setting("server_display_name", "Server name", "Crimson Skies | NA", "", "Server"), setting("harvest_yield_multiplier", "Harvest yield multiplier", "2.000000", "1.000000")],
  gameplay: [
    setting("pvp_mode", "PvP mode", "Limited", "Limited", "Combat"),
    setting("gathering_amount", "Gathering amount", "1.5", "1", "Rates"),
    setting("water_consumption_rate", "Water consumption", "0.5", "1", "Survival"),
    setting("sandworm_enabled", "Sandworms", "1", "1", "World"),
  ],
  fetchedAt: Date.parse("2026-12-13T12:00:00Z"),
  ...overrides,
});

const links = { serverInfoChannelId: "100000000000000001", rulesChannelId: "100000000000000002" };

describe("server settings panel", () => {
  it("reads its channel and notes from the environment", () => {
    expect(loadServerSettingsPanelConfig({})).toBeUndefined();
    expect(() => loadServerSettingsPanelConfig({ SERVER_SETTINGS_CHANNEL_ID: "nope" })).toThrow("SERVER_SETTINGS_CHANNEL_ID");
    expect(loadServerSettingsPanelConfig({ SERVER_SETTINGS_CHANNEL_ID: "100000000000000003", SERVER_SETTINGS_CONNECT_NOTE: "Password: ask staff.\\nNo VPNs." })).toEqual({
      channelId: "100000000000000003", serverName: undefined, connectNote: "Password: ask staff.\nNo VPNs.", modsNote: undefined,
    });
    expect(() => loadServerSettingsPanelConfig({ SERVER_SETTINGS_CHANNEL_ID: "100000000000000003", SERVER_SETTINGS_MODS_NOTE: "x".repeat(601) })).toThrow("600");
  });

  it("names the reboot time in plain words", () => {
    expect(rebootTime(DEFAULT_REBOOT_SCHEDULE)).toBe("4:00 AM Eastern time");
    expect(rebootTime({ hour: 13, minute: 30, timeZone: "Asia/Tokyo", wipeDay: null })).toBe("1:30 PM (Asia/Tokyo)");
  });

  it("lists rate-like live settings with their defaults, changed ones first", () => {
    expect(rateLines(live())).toEqual([
      "• Gathering amount: **1.5** (default 1)",
      "• Harvest yield multiplier: **2.000000** (default 1.000000)",
    ]);
    expect(rateLines(null)).toEqual([]);
  });

  it("covers connecting, PvP rules, rates and mods from the live reading", () => {
    const sections = serverSettingsSections({ channelId: "1", connectNote: "Ask staff for the password." }, live(), links, DEFAULT_REBOOT_SCHEDULE);
    const text = sections.join("\n");
    expect(text).toContain("Our game server's settings: rates, PvP rules, mods and how to connect.");
    expect(text).toContain("search for `Crimson Skies | NA`");
    expect(text).toContain("Ask staff for the password.");
    expect(text).toContain("<#100000000000000001>");
    expect(text).toContain("every day at **4:00 AM Eastern time**");
    expect(text).toContain("⚔️ **PvP:** on in the Deep Desert");
    expect(text).toContain("**Tuesday** reboot");
    expect(text).toContain("<#100000000000000002>");
    expect(text).toContain("Harvest yield multiplier");
    expect(text).toContain("🎒 **Inventory:** 80 slots, 500 volume");
    expect(text).toContain("### 🧩 MODS");
    expect(text).toContain("No mods or third-party tools are needed");
  });

  it("uses the owner's overrides and says so when PvP is on everywhere", () => {
    const reading = live({ gameplay: [setting("pvp_mode", "PvP mode", "FullPVP", "Limited", "Combat")] });
    const text = serverSettingsSections({ channelId: "1", serverName: "My Server", modsNote: "We run no mods." }, reading, {}, { ...DEFAULT_REBOOT_SCHEDULE, wipeDay: null }).join("\n");
    expect(text).toContain("search for `My Server`");
    expect(text).toContain("⚔️ **PvP:** on everywhere");
    expect(text).not.toContain("Hagga Basin:** PvE");
    expect(text).toContain("We run no mods.");
    expect(text).toContain("with the weekly Coriolis storm. Get");
    expect(text).toContain("the server information channel");
  });

  it("works without the dashboard feed and stays inside Discord's limits with many rates", () => {
    expect(serverSettingsSections({ channelId: "1" }, null, links).join("\n")).toContain("once the dashboard's server settings feed is connected");
    const many = live({ server: Array.from({ length: 60 }, (_, index) => setting(`rate_${index}`, `Some long rate multiplier name number ${index} `.repeat(3), "2.5", "1")) });
    const payload = buildServerSettingsPanel(serverSettingsSections({ channelId: "1", connectNote: "n".repeat(600), modsNote: "m".repeat(600) }, many, links), "-# Updated");
    expect(serverSettingsTextLength(payload)).toBeLessThanOrEqual(DISCORD_LIMITS.componentDisplayableText - 100);
    expect(countComponents(JSON.parse(JSON.stringify(payload.components)) as unknown)).toBeLessThanOrEqual(DISCORD_LIMITS.componentCount - 2);
  });

  it("posts once and edits only when what it shows changed", async () => {
    const sent: MessageCreateOptions[] = [];
    const edits: unknown[] = [];
    const stored = new Map<string, { id: string; author: { id: string }; components: unknown[]; edit: (payload: unknown) => Promise<void> }>();
    const channel = {
      id: "settings", isSendable: () => true,
      send: vi.fn((payload: MessageCreateOptions) => {
        sent.push(payload);
        const message = { id: `m${sent.length}`, author: { id: "bot" }, webhookId: null, components: JSON.parse(JSON.stringify(payload.components)) as unknown[], edit: (update: unknown) => { edits.push(update); return Promise.resolve(); } };
        stored.set(message.id, message);
        return Promise.resolve(message);
      }),
      messages: { fetch: vi.fn((options: string | { message?: string }) => {
        const id = typeof options === "string" ? options : options.message;
        if (id) return stored.has(id) ? Promise.resolve(stored.get(id)) : Promise.reject({ code: 10008 });
        return Promise.resolve(new Collection());
      }) },
    };
    const client = { panelStorage: createPanelStorage(), user: { id: "bot" }, channels: { fetch: vi.fn().mockResolvedValue(channel) } } as unknown as Client;
    const config = { channelId: "100000000000000003" };

    await ensureServerSettingsPanel(client, config, live(), links);
    await ensureServerSettingsPanel(client, config, live({ fetchedAt: Date.parse("2026-12-13T12:05:00Z") }), links);
    expect(sent).toHaveLength(1);
    expect(edits).toHaveLength(0);
    expect(sent[0]!.allowedMentions).toEqual({ parse: [] });

    await ensureServerSettingsPanel(client, config, live({ gameplay: [setting("pvp_mode", "PvP mode", "FullPVP", "Limited", "Combat")] }), links);
    expect(sent).toHaveLength(1);
    expect(edits).toHaveLength(1);
    expect(JSON.stringify(edits[0])).toContain("on everywhere");
  });

  it("does nothing without a channel", async () => {
    const client = { user: { id: "bot" }, channels: { fetch: vi.fn() } } as unknown as Client;
    await ensureServerSettingsPanel(client, undefined, null, links);
    expect(client.channels.fetch).not.toHaveBeenCalled();
  });
});
