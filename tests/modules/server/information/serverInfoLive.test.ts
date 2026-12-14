import { createPanelStorage } from "../../../helpers/panelStorage.js";
import { Collection, type Client, type MessageCreateOptions } from "discord.js";
import { describe, expect, it, vi } from "vitest";

import type { LiveServerConfig } from "../../../../src/infrastructure/http/dashboard/DashboardServerConfigClient.js";
import { currentEntries } from "../../../../src/modules/server/information/clientConfigNotice.js";
import { buildConfigScript, resolvePlayerConfig } from "../../../../src/modules/server/information/playerConfig.js";
import { buildGlance, glanceLines } from "../../../../src/modules/server/information/serverInfoGlance.js";
import { ensureServerInfoPanel } from "../../../../src/modules/server/information/serverInfoPanel.js";
import { refreshServerInfo } from "../../../../src/modules/server/information/serverInfoRefresh.js";
import { DISCORD_LIMITS, countComponents, countDisplayableText } from "../../../../src/shared/discord/discordLimits.js";
import { translate } from "../../../../src/shared/i18n/botPhrases.js";

vi.mock("../../../../src/shared/discord/imageFactory.js", () => ({
  createPanelBanner: () => ({ attachment: Buffer.from("banner"), name: "banner.png" }),
}));

const live = (overrides: Partial<LiveServerConfig> = {}): LiveServerConfig => ({
  clientGame: [
    "; Game.ini for the Dune: Awakening client.",
    "[/Script/DuneSandbox.BuildingSettings]",
    "m_MaxNumLandclaimSegments=12",
    "m_DefaultBuildAndFillTimeInSeconds=0.2",
    "[/Script/DuneSandbox.HydrationSubsystem]",
    "m_bHydrationEnabled=False",
    "sneaky`line=1",
    "'@=1",
  ].join("\n"),
  clientEngine: "[ConsoleVariables]\nVehicle.MaxVehiclesPerPlayer=50\n[Elsewhere]\nx=1",
  server: [{ id: "sandworm_enabled", label: "Sandworms", category: "World", value: "0", defaultValue: "1", changed: true }],
  gameplay: [
    { id: "pvp_mode", label: "PvP mode", category: "Combat", value: "FullPVP", defaultValue: "Limited", changed: true },
    { id: "gathering_amount", label: "Gathering amount", category: "Rates", value: "2.000000", defaultValue: "1.000000", changed: true },
    { id: "crafting_cost", label: "Crafting cost", category: "Rates", value: "1.000000", defaultValue: "1.000000", changed: false },
  ],
  fetchedAt: Date.parse("2026-12-08T16:00:00Z"),
  ...overrides,
});

function setup() {
  let next = 0;
  const sent: MessageCreateOptions[] = [];
  const edits: unknown[] = [];
  const messages = new Map<string, { id: string; author: { id: string }; webhookId: null; components: unknown[]; edit: (payload: unknown) => Promise<void>; delete: () => Promise<void> }>();
  const channel = {
    id: "server-info",
    isSendable: () => true,
    send: vi.fn((payload: MessageCreateOptions) => {
      sent.push(payload);
      const id = `m${++next}`;
      const message = { id, author: { id: "bot" }, webhookId: null, components: JSON.parse(JSON.stringify(payload.components)) as unknown[],
        edit: (update: unknown) => { edits.push(update); return Promise.resolve(); }, delete: () => Promise.resolve() };
      messages.set(id, message);
      return Promise.resolve(message);
    }),
    messages: { fetch: vi.fn((options: string | { message?: string; limit?: number }) => {
      const id = typeof options === "string" ? options : options.message;
      if (id) return messages.has(id) ? Promise.resolve(messages.get(id)) : Promise.reject({ code: 10008 });
      return Promise.resolve(new Collection());
    }) },
  };
  const client = { panelStorage: createPanelStorage(), user: { id: "bot" }, channels: { fetch: vi.fn().mockResolvedValue(channel) }, discordServerInfoChannelId: "server-info" } as unknown as Client;
  return { client, sent, edits };
}

describe("server info from the server's live settings", () => {
  it("lays the live client settings over the written ones and keeps everything else", () => {
    const config = resolvePlayerConfig(live());
    expect(config.building).toContain("m_MaxNumLandclaimSegments=12");
    expect(config.building).toContain("PolarCap_1");
    expect(config.fastBuild).toContain("m_DefaultBuildAndFillTimeInSeconds=0.2");
    expect(config.fastBuild).toContain("m_BuildAndFillStartThresholdTimerInSeconds=0.100000");
    expect(config.rest).toContain("[/Script/DuneSandbox.HydrationSubsystem]\nm_bHydrationEnabled=False");
    expect(config.landsraad).toContain("m_TaskGoalAmount=56000");
    expect(config.engine).toBe("[ConsoleVariables]\nVehicle.MaxVehiclesPerPlayer=50");
    expect(JSON.stringify(config)).not.toContain("sneaky");
    expect(JSON.stringify(config)).not.toContain("'@");
    expect(config.sections).toContain("/Script/DuneSandbox.HydrationSubsystem");

    const script = buildConfigScript(config);
    expect([...script].every((char) => char.charCodeAt(0) < 128)).toBe(true);
    expect(script).toContain("m_MaxNumLandclaimSegments=12");
    expect(script).toContain("'/Script/DuneSandbox.HydrationSubsystem'");
    expect(script.match(/\r\n'@\r\n/g)).toHaveLength(4);
  });

  it("is exactly the written settings without a live reading", () => {
    expect(resolvePlayerConfig()).toEqual(resolvePlayerConfig(null));
    expect(currentEntries(resolvePlayerConfig())).toEqual(currentEntries());
    expect(glanceLines(resolvePlayerConfig())).toEqual([
      "⚔️ **PvP:** on in the Deep Desert",
      "🏗️ **Building:** up to 9 landclaim segments, building restriction limits off, fast build optional",
      "🧰 **Base Backup Tool:** 30-minute time restriction",
      "🎒 **Inventory:** 80 slots, 500 volume",
      "🛠️ **Survival:** durability loss ×0.5, water use ×0.5 (×2 in storms)",
      "🏛️ **Landsraad:** 7-day cycle, 3 decrees to nominate, player voting on, territory control on, 2 control points per cycle, top 5 guilds on the highscore list, terms kept for 4 weeks",
      "📜 **Landsraad contracts:** up to 3 active, daily bonus of 70, task goal of 56,000",
      "🚙 **Vehicles:** up to 100 per player",
    ]);
  });

  it("writes the glance from the server and lists other changed settings", () => {
    const glance = buildGlance(resolvePlayerConfig(live()), live());
    expect(glance).toContain("⚔️ **PvP:** on everywhere");
    expect(glance).toContain("up to 12 landclaim segments");
    expect(glance).toContain("🚙 **Vehicles:** up to 50 per player");
    expect(glance).toContain("• Gathering amount: **2.000000**");
    expect(glance).toContain("• Sandworms: **off**");
    expect(glance).not.toContain("Crafting cost");
    expect(glance).not.toContain("PvP mode");
  });

  it("translates every glance line", () => {
    for (const line of buildGlance(resolvePlayerConfig(live()), live()).split("\n").filter((text) => /[A-Za-z]/.test(text) && !text.startsWith("•"))) {
      expect(translate("de", line), line).not.toBe(line);
      expect(translate("ja", line), line).not.toBe(line);
    }
  });

  it("stays inside Discord's limits even with many changed settings", async () => {
    const many = Array.from({ length: 200 }, (_, index) => ({ id: `setting_${index}`, label: `A rather long setting label number ${index}`, category: "x", value: "x".repeat(200), defaultValue: "1", changed: true }));
    const { client, sent } = setup();
    await ensureServerInfoPanel(client, "server-info", live({ server: many }));
    expect(sent).toHaveLength(2);
    for (const payload of sent) {
      const json = JSON.parse(JSON.stringify(payload.components)) as unknown;
      expect(countDisplayableText(json)).toBeLessThanOrEqual(DISCORD_LIMITS.componentDisplayableText);
      expect(countComponents(json)).toBeLessThanOrEqual(DISCORD_LIMITS.componentCount);
    }
    expect(JSON.stringify(sent[0]!.components)).toContain("more on the dashboard's Server config page");
  });

  it("edits the panel only when the server's settings change, and announces client changes", async () => {
    const { client, sent, edits } = setup();
    const reading = vi.fn().mockResolvedValue(live());
    (client as unknown as { dashboardServerConfig: unknown }).dashboardServerConfig = { getServerConfig: reading };
    await refreshServerInfo(client);
    expect(sent).toHaveLength(3); // panel, continuation, notice
    expect(JSON.stringify(sent[2]!.components)).toContain("+ Vehicle.MaxVehiclesPerPlayer=50");

    reading.mockResolvedValue(live({ fetchedAt: Date.parse("2026-12-08T16:05:00Z") }));
    await refreshServerInfo(client);
    expect(sent).toHaveLength(3);
    expect(edits).toHaveLength(0);

    reading.mockResolvedValue(live({ gameplay: [{ id: "pvp_mode", label: "PvP mode", category: "Combat", value: "NoPVP", defaultValue: "Limited", changed: true }] }));
    await refreshServerInfo(client);
    expect(edits).toHaveLength(1); // the glance changed; the client settings did not, so no new notice
    expect(sent).toHaveLength(3);
  });

  it("leaves the panel alone when the dashboard is set up but can't be read", async () => {
    const { client, sent } = setup();
    (client as unknown as { dashboardServerConfig: unknown }).dashboardServerConfig = { getServerConfig: vi.fn().mockRejectedValue(new Error("HTTP 503")) };
    await expect(refreshServerInfo(client)).rejects.toThrow("HTTP 503");
    expect(sent).toHaveLength(0);
  });
});
