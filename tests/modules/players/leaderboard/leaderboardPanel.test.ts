import { Collection, type Client, type Message } from "discord.js";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const snapshots = vi.hoisted(() => ({
  solaris: vi.fn(),
  dungeons: vi.fn(),
  playtime: vi.fn(),
  pvp: vi.fn(),
  holdings: vi.fn(),
}));

vi.mock("../../../../src/modules/players/leaderboard/holdingsLeaderboard.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../../../src/modules/players/leaderboard/holdingsLeaderboard.js")>()),
  getHoldingsSnapshot: snapshots.holdings,
}));

vi.mock("../../../../src/modules/players/leaderboard/solariLeaderboard.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../../../src/modules/players/leaderboard/solariLeaderboard.js")>()),
  getSolariSnapshot: snapshots.solaris,
}));
vi.mock("../../../../src/modules/players/leaderboard/dungeonLeaderboard.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../../../src/modules/players/leaderboard/dungeonLeaderboard.js")>()),
  getDungeonSnapshot: snapshots.dungeons,
}));

vi.mock("../../../../src/modules/players/leaderboard/playtimeLeaderboard.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../../../src/modules/players/leaderboard/playtimeLeaderboard.js")>()),
  getPlaytimeSnapshot: snapshots.playtime,
}));

vi.mock("../../../../src/modules/players/leaderboard/pvpLeaderboard.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../../../src/modules/players/leaderboard/pvpLeaderboard.js")>()),
  getPvpSnapshot: snapshots.pvp,
}));

import {
  boardRenderKey,
  buildLeaderboardPanel,
  createLeaderboardPublisher,
  isLeaderboardPanel,
  loadBoardView,
  readLeaderboardPanelConfig,
  safeLeaderboardPanelConfig,
} from "../../../../src/modules/players/leaderboard/leaderboardPanel.js";
import { translate } from "../../../../src/shared/i18n/botPhrases.js";
import { DISCORD_LIMITS, countComponents, countDisplayableText } from "../../../../src/shared/discord/discordLimits.js";
import { createPanelStorage } from "../../../helpers/panelStorage.js";

const channelId = "123456789012345678";
const dungeonChannelId = "223456789012345678";
const playtimeChannelId = "323456789012345678";
const entry = (id: string, name: string, balance: string) => ({ id, name, bank: balance, coins: "0", stored: "0", balance });
const solarisSnapshot = (top: string) => ({ entries: [entry("1", "Paul", top), entry("2", "Chani", "500")], failed: 0, truncated: false, generatedAt: 0 });
const dungeonSnapshot = { supported: true, generatedAt: 0, records: [{ dungeonId: "DA_Dgn_012_OldCistern", difficulty: 2, durationMs: 754_300, playerCount: 2, runCount: 4, party: ["Paul", "Chani"] }] };

type FakeMessage = { id: string; author: { id: string }; webhookId: null; interaction: null; interactionMetadata: null; components: unknown[]; edit: ReturnType<typeof vi.fn>; delete: ReturnType<typeof vi.fn> };

function fakeClient() {
  const history = new Collection<string, FakeMessage>();
  const toJson = (components: unknown[]) => components.map((component) => (component as { toJSON?: () => unknown }).toJSON?.() ?? component);
  const send = vi.fn().mockImplementation((payload: { components?: unknown[] }) => {
    const id = String(history.size + 1);
    const message: FakeMessage = {
      id, author: { id: "bot" }, webhookId: null, interaction: null, interactionMetadata: null, components: toJson(payload.components ?? []),
      edit: vi.fn().mockImplementation((edit: { components?: unknown[] }) => { message.components = toJson(edit.components ?? []); return Promise.resolve(message); }),
      delete: vi.fn().mockImplementation(() => { history.delete(id); return Promise.resolve(); }),
    };
    history.set(id, message);
    return Promise.resolve(message);
  });
  const fetch = vi.fn().mockImplementation((options: unknown) => typeof options === "object" && options !== null && "message" in options
    ? history.has(String(options.message)) ? Promise.resolve(history.get(String(options.message))) : Promise.reject({ code: 10008 })
    : Promise.resolve(history));
  const channel = { id: channelId, isSendable: () => true, messages: { fetch }, send };
  // Every board's channel id resolves to the same fake channel; posts stay apart by panel key.
  const client = { panelStorage: createPanelStorage(), user: { id: "bot" }, duneApi: { call: vi.fn() }, channels: { fetch: vi.fn().mockResolvedValue(channel) } } as unknown as Client;
  return { client, history, send };
}

beforeEach(() => {
  vi.stubEnv("DISCORD_SHARD_ID", "0");
  snapshots.solaris.mockResolvedValue(solarisSnapshot("1000"));
  snapshots.dungeons.mockResolvedValue(dungeonSnapshot);
  snapshots.pvp.mockResolvedValue({ supported: true, entries: [{ name: "Feyd", kills: 12, deaths: 3 }], generatedAt: 0 });
  snapshots.playtime.mockResolvedValue({ entries: [{ id: "1", name: "Paul", seconds: 1_234_567 }], missing: 0, truncated: false, generatedAt: 0 });
  snapshots.holdings.mockResolvedValue({
    iceSupported: true,
    basesSupported: true,
    ice: [{ name: "Liet", carried: "1200", stored: "34000", total: "35200" }],
    builders: [{ name: "Stilgar", pieces: 1420, placeables: 96, bases: 2 }],
    failed: 0,
    truncated: false,
    generatedAt: 0,
  });
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.clearAllMocks();
});

describe("live leaderboard settings", () => {
  it("is off without channels and gives each board its own channel", () => {
    expect(readLeaderboardPanelConfig({})).toBeNull();
    expect(readLeaderboardPanelConfig({ LEADERBOARD_SOLARIS_CHANNEL_ID: channelId })).toEqual({ refreshMinutes: 2, boards: [{ kind: "solaris", channelId }] });
    expect(readLeaderboardPanelConfig({ LEADERBOARD_DUNGEONS_CHANNEL_ID: dungeonChannelId, LEADERBOARD_PLAYTIME_CHANNEL_ID: ` ${playtimeChannelId} `, LEADERBOARD_REFRESH_MINUTES: "10" })).toEqual({
      refreshMinutes: 10,
      boards: [{ kind: "dungeons", channelId: dungeonChannelId }, { kind: "playtime", channelId: playtimeChannelId }],
    });
  });

  it("rejects wrong values, and the safe reader only turns the feature off", () => {
    expect(() => readLeaderboardPanelConfig({ LEADERBOARD_PLAYTIME_CHANNEL_ID: "general" })).toThrow("LEADERBOARD_PLAYTIME_CHANNEL_ID");
    expect(() => readLeaderboardPanelConfig({ LEADERBOARD_SOLARIS_CHANNEL_ID: channelId, LEADERBOARD_REFRESH_MINUTES: "0" })).toThrow("LEADERBOARD_REFRESH_MINUTES");
    expect(() => readLeaderboardPanelConfig({ LEADERBOARD_SOLARIS_CHANNEL_ID: channelId, LEADERBOARD_REFRESH_MINUTES: "1.5" })).toThrow("LEADERBOARD_REFRESH_MINUTES");
    expect(safeLeaderboardPanelConfig({ LEADERBOARD_SOLARIS_CHANNEL_ID: channelId, LEADERBOARD_REFRESH_MINUTES: "999" })).toBeNull();
  });
});

describe("live leaderboard post", () => {
  it("stays inside Discord's Components V2 limits with a full weekly section", async () => {
    const { client } = fakeClient();
    snapshots.solaris.mockResolvedValue({ ...solarisSnapshot("1"), entries: Array.from({ length: 50 }, (_, index) => entry(String(index + 1), "W".repeat(40), "9".repeat(20))) });
    const weekly = { weekId: "2026-11-30", endsAt: Date.parse("2026-12-07T00:00:00Z"), prizes: ["1000000", "500000", "250000"], standings: Array.from({ length: 10 }, (_, index) => ({ rank: index + 1, name: "W".repeat(40), gain: "9".repeat(15) })), last: { weekId: "2026-11-23", winners: [1, 2, 3].map((rank) => ({ rank, name: "W".repeat(40), gain: "9".repeat(15), prize: "1000000", payment: "paid" as const })) } };
    (client as unknown as { dashboardWeekly: unknown }).dashboardWeekly = { getWeekly: () => Promise.resolve({ solaris: weekly, dungeons: null, fetchedAt: 0 }) };
    const payload = buildLeaderboardPanel(await loadBoardView(client, "solaris"), 2, Date.now());
    const json = (payload.components ?? []).map((component) => (component as { toJSON: () => unknown }).toJSON());
    expect(countComponents(json) + 2).toBeLessThanOrEqual(DISCORD_LIMITS.componentCount);
    expect(countDisplayableText(json)).toBeLessThanOrEqual(DISCORD_LIMITS.componentDisplayableText - 40);
    expect(JSON.stringify(json)).toContain("Most Solaris earned this week");
    expect(JSON.stringify(json)).toContain("All-time top 10");
  });

  it("changes its render key only when the standings change", async () => {
    const { client } = fakeClient();
    const first = boardRenderKey(await loadBoardView(client, "solaris"), 2);
    expect(boardRenderKey(await loadBoardView(client, "solaris"), 2)).toBe(first);
    snapshots.solaris.mockResolvedValue(solarisSnapshot("2000"));
    expect(boardRenderKey(await loadBoardView(client, "solaris"), 2)).not.toBe(first);
  });

  it("gives the PvP board its own channel and shows kills, deaths and K/D", async () => {
    expect(readLeaderboardPanelConfig({ LEADERBOARD_PVP_CHANNEL_ID: channelId })).toEqual({ refreshMinutes: 2, boards: [{ kind: "pvp", channelId }] });
    const { client } = fakeClient();
    const json = JSON.stringify((buildLeaderboardPanel(await loadBoardView(client, "pvp"), 2, 0).components ?? []).map((component) => (component as { toJSON: () => unknown }).toJSON()));
    expect(json).toContain("PvP Leaderboard");
    expect(json).toContain("Most PvP kills");
    expect(json).toContain("🥇 Feyd — **12 kills** · 3 deaths · K/D ratio **4.00**");
    expect(json).toContain("/leaderboard pvp");
  });

  it("gives Processed Ice and base builders their own channels and rows", async () => {
    expect(readLeaderboardPanelConfig({ LEADERBOARD_ICE_CHANNEL_ID: channelId, LEADERBOARD_BUILDERS_CHANNEL_ID: dungeonChannelId })).toEqual({
      refreshMinutes: 2,
      boards: [{ kind: "ice", channelId }, { kind: "builders", channelId: dungeonChannelId }],
    });
    const { client } = fakeClient();
    const render = async (kind: "ice" | "builders") => JSON.stringify((buildLeaderboardPanel(await loadBoardView(client, kind), 2, 0).components ?? []).map((component) => (component as { toJSON: () => unknown }).toJSON()));
    const ice = await render("ice");
    expect(ice).toContain("Processed Ice Leaderboard");
    expect(ice).toContain("🥇 Liet — **35,200** Processed Ice\\n-# 1,200 carried · 34,000 in bases");
    const builders = await render("builders");
    expect(builders).toContain("Top Base Builders");
    expect(builders).toContain("🥇 Stilgar — **1,420 pieces**\\n-# 2 bases · 96 objects placed");
  });

  it("explains a Console that cannot read Processed Ice", async () => {
    snapshots.holdings.mockResolvedValue({ iceSupported: false, basesSupported: true, ice: [], builders: [], failed: 0, truncated: false, generatedAt: 0 });
    const { client } = fakeClient();
    expect((await loadBoardView(client, "ice")).body).toContain("cannot read Processed Ice yet");
  });

  it("adds page buttons that open a private copy when a board has more than one page", async () => {
    const { client } = fakeClient();
    const render = async () => JSON.stringify((buildLeaderboardPanel(await loadBoardView(client, "playtime"), 2, 0).components ?? []).map((component) => (component as { toJSON: () => unknown }).toJSON()));
    expect(await render()).not.toContain("leaderboard-page:live");
    snapshots.playtime.mockResolvedValue({ entries: Array.from({ length: 25 }, (_, index) => ({ id: String(index + 1), name: `P${index}`, seconds: 1_000 - index })), missing: 0, truncated: false, generatedAt: 0 });
    const json = await render();
    expect(json).toContain("leaderboard-page:live:next:playtime:1");
    expect(json).toContain("leaderboard-page:live:last:playtime:1");
    expect(json).toContain("Page 1 of 3");
    expect(translate("de", "-# Live leaderboard · Checked every 2 minutes · Page 1 of 3")).toBe("-# Live-Rangliste · Wird alle 2 Minuten geprüft · Seite 1 von 3");
  });

  it("shows the playtime board in hours", async () => {
    const { client } = fakeClient();
    const payload = buildLeaderboardPanel(await loadBoardView(client, "playtime"), 2, 0);
    const json = JSON.stringify((payload.components ?? []).map((component) => (component as { toJSON: () => unknown }).toJSON()));
    expect(json).toContain("Playtime Leaderboard");
    expect(json).toContain("Most time played");
    expect(json).toContain("🥇 Paul — **342h 56m**");
  });

  it("translates its own lines", () => {
    expect(translate("de", "-# Live leaderboard · Checked every 2 minutes · Use `/leaderboard solaris` to see every page")).toBe("-# Live-Rangliste · Wird alle 2 Minuten geprüft · Nutze `/leaderboard solaris`, um alle Seiten zu sehen");
    expect(translate("fr", "-# 12 players ranked · Updated <t:1:R>")).toBe("-# 12 joueurs classés · Mis à jour <t:1:R>");
    expect(translate("ja", "### All-time top 10")).toBe("### 歴代トップ10");
  });

  it("never mistakes a /leaderboard reply for the live post", () => {
    const components = [{ type: 17, components: [{ type: 10, content: "## 💰 Solari Leaderboard" }, { type: 10, content: "-# Live leaderboard" }] }];
    expect(isLeaderboardPanel({ components, interaction: null, interactionMetadata: null } as unknown as Message, "solaris")).toBe(true);
    expect(isLeaderboardPanel({ components, interaction: null, interactionMetadata: null } as unknown as Message, "dungeons")).toBe(false);
    expect(isLeaderboardPanel({ components, interaction: null, interactionMetadata: { id: "1" } } as unknown as Message, "solaris")).toBe(false);
  });
});

describe("live leaderboard publisher", () => {
  const config = { refreshMinutes: 2, boards: [{ kind: "solaris" as const, channelId }, { kind: "dungeons" as const, channelId: dungeonChannelId }] };

  it("posts each board once in its own channel, edits only on change and recreates a deleted post", async () => {
    const { client, history, send } = fakeClient();
    const publish = createLeaderboardPublisher(client, config);
    await publish(1_000);
    expect(send).toHaveBeenCalledTimes(2);
    expect(vi.mocked(client.channels.fetch).mock.calls.map(([id]) => id)).toEqual([channelId, dungeonChannelId]);
    const [solaris, dungeons] = [...history.values()];
    expect(JSON.stringify(solaris!.components)).toContain("Translate");

    await publish(2_000);
    expect(send).toHaveBeenCalledTimes(2);
    expect(solaris!.edit).not.toHaveBeenCalled();

    snapshots.solaris.mockResolvedValue(solarisSnapshot("5000"));
    await publish(3_000);
    expect(solaris!.edit).toHaveBeenCalledTimes(1);
    expect(dungeons!.edit).not.toHaveBeenCalled();
    expect(JSON.stringify(solaris!.components)).toContain("<t:3:R>");

    history.delete(dungeons!.id);
    await publish(4_000);
    expect(send).toHaveBeenCalledTimes(3);
  });

  it("keeps the last post when a board cannot be read and still updates the other", async () => {
    const { client, send } = fakeClient();
    snapshots.solaris.mockRejectedValue(new Error("Console down"));
    await createLeaderboardPublisher(client, config)(1_000);
    expect(send).toHaveBeenCalledTimes(1);
    expect(JSON.stringify(send.mock.calls[0]![0])).toContain("Dungeon Records");
  });

  it("does nothing outside shard 0", async () => {
    vi.stubEnv("DISCORD_SHARD_ID", "1");
    const { client, send } = fakeClient();
    await createLeaderboardPublisher(client, config)(1_000);
    expect(send).not.toHaveBeenCalled();
  });
});
