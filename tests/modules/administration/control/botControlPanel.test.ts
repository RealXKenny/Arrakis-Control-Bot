import { describe, expect, it, vi } from "vitest";

import { buildBotControlPanel } from "../../../../src/modules/administration/control/botControlPanel.js";
import { botStatus, canControlBot, handleBotControl, handleBotControlPanelMenu } from "../../../../src/modules/administration/control/botControlActions.js";
import { formatCommunityStats, formatPanelStats, serverStatsFrom, type ControlPanelStats } from "../../../../src/modules/administration/control/botControlStats.js";
import { persistentPanelLabels, persistentPanelTasks, refreshPersistentPanel } from "../../../../src/modules/administration/control/panelRefresh.js";
import { DISCORD_LIMITS, countComponents, countDisplayableText } from "../../../../src/shared/discord/discordLimits.js";

const STATUS_STDOUT = "=== Dune status ===\nOverall:   READY\nRegion:    Europe\nPopulation: 12 / 60\n";
const SERVICES_STDOUT = "NAMES              STATUS\ndune-game          Up 3 hours\ndune-db            Exited (1) 2 minutes ago\n";

function stats(overrides: Partial<ControlPanelStats> = {}): ControlPanelStats {
  return {
    version: "2.0.30",
    discord: { ready: true, pingMs: 42, uptimeMs: 3_660_000, guilds: 1, members: 1_234, shards: 1 },
    runtime: null,
    server: null,
    at: 1_765_000_000_000,
    ...overrides,
  };
}

/** A button press from the guild owner on the panel; every reply method is a spy. */
function press(customId: string, client: Record<string, unknown> = {}) {
  return {
    customId,
    user: { id: "guild-owner", tag: "owner" },
    guild: { ownerId: "guild-owner", name: "Arrakis" },
    guildId: "guild",
    client: { auditLogger: { send: vi.fn().mockResolvedValue(undefined) }, ...client },
    reply: vi.fn().mockResolvedValue(undefined),
    update: vi.fn().mockResolvedValue(undefined),
    deferReply: vi.fn().mockResolvedValue(undefined),
    deferUpdate: vi.fn().mockResolvedValue(undefined),
    editReply: vi.fn().mockResolvedValue(undefined),
  };
}

describe("bot control panel", () => {
  it("renders every owner operation with stable custom IDs", () => {
    const panel = buildBotControlPanel({ music: {}, leveling: {}, voiceRooms: {}, chatBridge: {}, discordAdapter: {} } as never);
    const json = JSON.stringify(panel.toJSON());
    for (const action of ["status", "refresh-panels", "reload", "resync", "restart"]) {
      expect(json).toContain(`bot-control:${action}`);
    }
    expect(json).toContain("Bot control center");
  });

  it("adds stats, diagnostics, game server and per-panel controls within Discord's limits", () => {
    const panel = buildBotControlPanel({ music: {}, leveling: {}, voiceRooms: {}, chatBridge: {}, discordAdapter: {}, duneApi: {} } as never, {
      stats: stats({ server: { overall: "READY", population: "12 / 60", cpuPercent: 41, memoryPercent: 63, diskPercent: 70, issues: [] } }),
      panelLabels: Array.from({ length: 30 }, (_, index) => `panel ${index}`),
    }).toJSON();
    const json = JSON.stringify(panel);
    for (const action of ["stats", "diagnostics", "community", "server", "services", "health", "backups", "create-backup", "server-start", "server-restart", "server-stop", "panel"]) {
      expect(json).toContain(`bot-control:${action}`);
    }
    expect(json).toContain("Live stats");
    expect(json).toContain("1,234 members");
    // Discord allows 25 menu options.
    expect(json).toContain("panel 24");
    expect(json).not.toContain("panel 25");
    expect(countComponents(panel)).toBeLessThanOrEqual(DISCORD_LIMITS.componentCount);
    expect(countDisplayableText(panel)).toBeLessThanOrEqual(4_000);
  });

  it("leaves out the game server controls without a Console and the menu without panels", () => {
    const json = JSON.stringify(buildBotControlPanel({ duneApi: undefined } as never).toJSON());
    expect(json).not.toContain("bot-control:server-stop");
    expect(json).not.toContain("bot-control:panel");
    expect(json).toContain("Reading the latest numbers");
  });

  it("shows the game server line, health issues and a Console outage on the panel", () => {
    const sample = { status: { stdout: STATUS_STDOUT }, services: { stdout: SERVICES_STDOUT }, performance: { cpuPercent: 41.2, memory: { percent: 63 }, disk: { percent: 95 } } };
    const server = serverStatsFrom(sample, Date.now());
    expect(server).toMatchObject({ overall: "READY", population: "12 / 60", cpuPercent: 41.2, diskPercent: 95 });
    const text = formatPanelStats(stats({ server }));
    expect(text).toContain("**READY** · 12 / 60 · CPU 41% · RAM 63% · Disk 95%");
    expect(text).toContain("Service down");
    expect(text).toContain("Disk almost full");
    expect(formatPanelStats(stats({ server: serverStatsFrom({}, Date.now()) }))).toContain("The Dune Console did not answer.");
  });

  it("summarizes community numbers only for features that are on", () => {
    const text = formatCommunityStats({
      tickets: { open: 3, unclaimed: 1, opened24h: 2, opened7d: 9, closed7d: 8, medianCloseHours7d: 4.25, openedPerDay: [], byCategory: [] },
      suggestions: null, giveaways: { active: 1, activeEntries: 1, ended30d: 2 }, honeypot: null, applications: null, reminders: null,
      levels: { members: 50, active7d: 20 }, messages: null, voiceRooms: null, commandUsage: null,
    }, { members: 1_234, guilds: 1 });
    expect(text).toContain("Tickets: 3 open (1 unclaimed)");
    expect(text).toContain("median close 4.3 h");
    expect(text).toContain("1 running (1 entry)");
    expect(text).toContain("Leveling: 50 ranked members");
    expect(text).not.toContain("Suggestions");
  });

  it("asks before stopping the server and stops it only after the confirmation", async () => {
    const call = vi.fn().mockResolvedValue({ message: "Stopping." });
    const ask = press("bot-control:server-stop", { duneApi: { call } });
    await handleBotControl(ask as never);
    expect(call).not.toHaveBeenCalled();
    expect(JSON.stringify(ask.reply.mock.calls[0]?.[0])).toContain("bot-control:confirm:server-stop");

    const confirm = press("bot-control:confirm:server-stop", { duneApi: { call } });
    await handleBotControl(confirm as never);
    expect(call).toHaveBeenCalledWith("POST", "/api/server/stop", { body: {} });
    expect(confirm.editReply).toHaveBeenLastCalledWith(expect.objectContaining({ content: expect.stringContaining("Stopping.") }));
    expect(confirm.client.auditLogger.send).toHaveBeenCalledOnce();
  });

  it("reports a failed server restart without retrying it", async () => {
    const call = vi.fn().mockRejectedValue(new Error("Console unavailable"));
    const confirm = press("bot-control:confirm:server-restart", { duneApi: { call } });
    await handleBotControl(confirm as never);
    expect(call).toHaveBeenCalledOnce();
    expect(confirm.editReply).toHaveBeenLastCalledWith(expect.objectContaining({ content: expect.stringContaining("Console unavailable") }));
  });

  it("refuses members without the Owner role before touching the Console", async () => {
    const call = vi.fn();
    const interaction = { ...press("bot-control:confirm:server-stop", { duneApi: { call } }), user: { id: "member", tag: "member" }, member: { roles: ["other"] } };
    await handleBotControl(interaction as never);
    expect(call).not.toHaveBeenCalled();
    expect(interaction.reply).toHaveBeenCalledWith(expect.objectContaining({ content: expect.stringContaining("Only the Discord server owner") }));
  });

  it("creates a backup and lists backups privately", async () => {
    const call = vi.fn().mockImplementation((method: string) => Promise.resolve(method === "POST" ? { message: "Backup queued." } : { backups: [{ createdAt: "2026-12-12T04:00:00Z" }, { createdAt: "2026-12-13T04:00:00Z" }] }));
    const create = press("bot-control:create-backup", { duneApi: { call } });
    await handleBotControl(create as never);
    expect(call).toHaveBeenCalledWith("POST", "/api/backups/create", { body: {} });
    expect(create.editReply).toHaveBeenCalledWith(expect.objectContaining({ content: expect.stringContaining("Backup queued.") }));

    const list = press("bot-control:backups", { duneApi: { call } });
    await handleBotControl(list as never);
    expect(list.editReply).toHaveBeenCalledWith(expect.objectContaining({ content: expect.stringContaining("Stored: **2**") }));
  });

  it("runs the health check on demand and lists what is wrong", async () => {
    const call = vi.fn().mockImplementation((_method: string, route: string) => Promise.resolve(route === "/api/server/services" ? { stdout: SERVICES_STDOUT } : route === "/api/server/status" ? { stdout: STATUS_STDOUT } : {}));
    const interaction = press("bot-control:health", { duneApi: { call } });
    await handleBotControl(interaction as never);
    expect(interaction.editReply).toHaveBeenCalledWith(expect.objectContaining({ content: expect.stringContaining("`dune-db` is `Exited (1) 2 minutes ago`") }));
  });

  it("refreshes the stats on the panel message in place", async () => {
    const interaction = press("bot-control:stats", {
      isReady: () => true, ws: { ping: 30 }, uptime: 60_000, guilds: { cache: { size: 1, reduce: () => 10 } },
      duneApi: { call: vi.fn().mockResolvedValue({ stdout: STATUS_STDOUT }) },
    });
    await handleBotControl(interaction as never);
    expect(interaction.deferUpdate).toHaveBeenCalledOnce();
    expect(interaction.deferReply).not.toHaveBeenCalled();
    expect(JSON.stringify(interaction.editReply.mock.calls[0]?.[0])).toContain("10 members");
  });

  it("refreshes one panel from the menu and reports a panel that is gone", async () => {
    const publishPanel = vi.fn().mockResolvedValue(undefined);
    const client = { music: { publishPanel } };
    expect(persistentPanelLabels(client as never)).toEqual(["music panel"]);
    await expect(refreshPersistentPanel(client as never, "music panel")).resolves.toEqual({ label: "music panel", status: "updated" });
    await expect(refreshPersistentPanel(client as never, "ticket panel")).resolves.toBeNull();

    const menu = { ...press("bot-control:panel", client), values: ["music panel"] };
    await handleBotControlPanelMenu(menu as never);
    expect(publishPanel).toHaveBeenCalledTimes(2);
    expect(menu.editReply).toHaveBeenCalledWith(expect.objectContaining({ content: "Updated the music panel." }));
  });

  it("limits controls to the guild owner or configured Owner role", () => {
    process.env.OWNER_ROLE_ID = "owner-role";
    expect(canControlBot({ user: { id: "guild-owner" }, guild: { ownerId: "guild-owner" } } as never)).toBe(true);
    expect(canControlBot({ user: { id: "operator" }, guild: { ownerId: "guild-owner" }, member: { roles: ["owner-role"] } } as never)).toBe(true);
    expect(canControlBot({ user: { id: "member" }, guild: { ownerId: "guild-owner" }, member: { roles: ["other"] } } as never)).toBe(false);
    delete process.env.OWNER_ROLE_ID;
  });

  it("summarizes live core and optional service health", () => {
    const status = botStatus({
      isReady: () => true,
      ws: { ping: 42 },
      uptime: 3_660_000,
      guilds: { cache: { size: 2 } },
      tickets: {},
      music: { auditSnapshot: () => ({ available: true, connected: false }) },
    } as never);
    expect(status).toContain("42 ms");
    expect(status).toContain("Lavalink ready");
    expect(status).toContain("1h 1m");
  });

  it("refreshes configured persistent panels and skips missing destinations", () => {
    const stormChannel = process.env.STORM_CHANNEL_ID;
    delete process.env.STORM_CHANNEL_ID;
    const tasks = persistentPanelTasks({
      discordBotControlChannelId: "control",
      discordRolePanelChannelId: "roles",
      discordVerifyChannelId: undefined,
      discordAdapter: {},
      discordAdapterLinkPanelChannelId: "links",
      music: { publishPanel: () => Promise.resolve() },
      voiceRooms: { panel: () => Promise.resolve() },
    } as never, {} as never);
    if (stormChannel === undefined) delete process.env.STORM_CHANNEL_ID;
    else process.env.STORM_CHANNEL_ID = stormChannel;

    expect(tasks.map((task) => task.label)).toEqual([
      "bot control panel",
      "role panel",
      "player link panel",
      "music panel",
      "voice panel",
    ]);
  });

  it("refreshes the donation panel only when its channel is set", () => {
    expect(persistentPanelTasks({ donationPanel: { channelId: "donate", url: "https://ko-fi.com/example" } } as never).map((task) => task.label)).toContain("donation panel");
    expect(persistentPanelTasks({} as never).map((task) => task.label)).not.toContain("donation panel");
  });

  it("refreshes the base import panel only when its channel and the dashboard are set", () => {
    const labels = (client: object) => persistentPanelTasks(client as never).map((task) => task.label);
    expect(labels({ baseImportPanelChannelId: "bases", dashboardBaseBackups: {} })).toContain("base import panel");
    expect(labels({ baseImportPanelChannelId: "bases" })).not.toContain("base import panel");
    expect(labels({ dashboardBaseBackups: {} })).not.toContain("base import panel");
  });
});

describe("duplicate thread button", () => {
  it("is on the panel and only lists duplicates until the owner confirms", async () => {
    expect(JSON.stringify(buildBotControlPanel({} as never).toJSON())).toContain("bot-control:duplicate-threads");
    const ask = press("bot-control:duplicate-threads", { user: { id: "900000000000000001" } });
    Object.assign(ask.guild, {
      members: { me: { id: "900000000000000001" } },
      channels: { fetchActiveThreads: vi.fn().mockResolvedValue({ threads: new Map() }), fetch: vi.fn().mockResolvedValue(new Map()) },
    });
    await handleBotControl(ask as never);
    expect(ask.deferReply).toHaveBeenCalledOnce();
    expect(ask.editReply).toHaveBeenLastCalledWith(expect.objectContaining({ content: expect.stringContaining("No duplicates found"), components: [] }));
  });
});
