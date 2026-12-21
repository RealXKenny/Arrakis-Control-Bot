import { Collection, type Client, type Message } from "discord.js";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { PlayerActivityConfig } from "../../../../src/infrastructure/config/playerActivity.js";
import {
  buildPlayerListPanel,
  createPlayerActivityTick,
  isPlayerListPanel,
  joinNames,
  playerListRenderKey,
  splitOffline,
  withoutHiddenPlayers,
  type PlayerListView,
} from "../../../../src/modules/players/activity/playerListPanel.js";
import { DISCORD_LIMITS, countComponents, countDisplayableText } from "../../../../src/shared/discord/discordLimits.js";
import { translate } from "../../../../src/shared/i18n/botPhrases.js";
import { createPanelStorage } from "../../../helpers/panelStorage.js";

const listChannelId = "123456789012345678";
const config: PlayerActivityConfig = { listChannelId, countChannelId: null, refreshMinutes: 2, maxPlayers: 60, countChannelName: null, hiddenPlayers: [] };
const player = (id: number, name: string, lastSeen?: number) => (lastSeen === undefined ? { key: `id:${id}`, name } : { key: `id:${id}`, name, lastSeen });
const toJson = (components: readonly unknown[] | undefined) => (components ?? []).map((component) => (component as { toJSON?: () => unknown }).toJSON?.() ?? component);

type FakeMessage = { id: string; author: { id: string }; webhookId: null; interaction: null; interactionMetadata: null; components: unknown[]; edit: ReturnType<typeof vi.fn>; delete: ReturnType<typeof vi.fn> };

function fakeClient(directory: { online: unknown[]; offline: unknown[] }) {
  const history = new Collection<string, FakeMessage>();
  const send = vi.fn().mockImplementation((payload: { components?: unknown[] }) => {
    const id = String(history.size + 1);
    const message: FakeMessage = {
      id, author: { id: "bot" }, webhookId: null, interaction: null, interactionMetadata: null, components: toJson(payload.components),
      edit: vi.fn().mockImplementation((edit: { components?: unknown[] }) => { message.components = toJson(edit.components); return Promise.resolve(message); }),
      delete: vi.fn().mockResolvedValue(undefined),
    };
    history.set(id, message);
    return Promise.resolve(message);
  });
  const fetch = vi.fn().mockImplementation((options: unknown) => typeof options === "object" && options !== null && "message" in options
    ? history.has(String(options.message)) ? Promise.resolve(history.get(String(options.message))) : Promise.reject({ code: 10008 })
    : Promise.resolve(history));
  const channel = { id: listChannelId, isSendable: () => true, messages: { fetch }, send };
  const call = vi.fn().mockImplementation((_method: string, _route: string, options: { query: { status: "online" | "offline" } }) => {
    const rows = directory[options.query.status];
    return Promise.resolve({ rows, totalCount: rows.length });
  });
  const client = { panelStorage: createPanelStorage(), user: { id: "bot", username: "Arrakis Control", globalName: null }, duneApi: { call }, channels: { fetch: vi.fn().mockResolvedValue(channel) } } as unknown as Client;
  return { client, history, send, call };
}

beforeEach(() => vi.stubEnv("DISCORD_SHARD_ID", "0"));
afterEach(() => {
  vi.unstubAllEnvs();
  vi.clearAllMocks();
});

describe("live player list post", () => {
  it("joins names until its budget and counts the rest", () => {
    const players = [player(1, "Paul"), player(2, "Chani"), player(3, "**Feyd**")];
    expect(joinNames(players, 100)).toEqual({ text: "Paul, Chani, \\*\\*Feyd\\*\\*", hidden: 0 });
    expect(joinNames(players, 11)).toEqual({ text: "Paul, Chani", hidden: 1 });
  });

  it("shows the online and offline counts, the server's slots apart from them, and both lists", () => {
    const view: PlayerListView = { online: [player(1, "Paul"), player(2, "Chani")], offline: [player(3, "Jessica")], offlineTruncated: false };
    const json = JSON.stringify(toJson(buildPlayerListPanel(view, config, 5_000).components));
    expect(json).toContain("## Player activity");
    expect(json).toContain("🟢 **2 players online** · 1 player offline · 60 player slots · Last change <t:5:R>");
    expect(json).toContain("### 🟢 Online now (2)\\nPaul, Chani");
    expect(json).toContain("### ⚫ Offline (1)\\nJessica");
    expect(json).toContain("-# Live player list · Checked every 2 minutes");
    const empty = JSON.stringify(toJson(buildPlayerListPanel({ online: [], offline: [], offlineTruncated: true }, config, 0).components));
    expect(empty).toContain("Nobody is online right now.");
    expect(empty).toContain("### ⚫ Offline (0+)");
    expect(empty).toContain("🟢 **0 players online** · 0+ players offline");
  });

  it("stays inside Discord's Components V2 limits with a full server and a long offline list", () => {
    const long = (count: number, offset: number) => Array.from({ length: count }, (_, index) => player(index + offset, "W".repeat(32)));
    const payload = buildPlayerListPanel({ online: long(60, 0), offline: long(2_000, 100), offlineTruncated: true }, config, Date.now());
    const json = toJson(payload.components);
    expect(countComponents(json) + 2).toBeLessThanOrEqual(DISCORD_LIMITS.componentCount);
    // Room left for the shared Translate button.
    expect(countDisplayableText(json)).toBeLessThanOrEqual(DISCORD_LIMITS.componentDisplayableText - 40);
    expect(JSON.stringify(json)).toMatch(/-# [\d,]+ more not shown/);
    expect(payload.allowedMentions).toEqual({ parse: [] });

    const seen = Array.from({ length: 2_000 }, (_, index) => player(index + 100, "W".repeat(32), 1_700_000_000_000 + index * 1_000));
    const withTimes = toJson(buildPlayerListPanel({ online: long(60, 0), offline: seen, offlineTruncated: true }, config, Date.now()).components);
    expect(countDisplayableText(withTimes)).toBeLessThanOrEqual(DISCORD_LIMITS.componentDisplayableText - 40);
    expect(JSON.stringify(withTimes)).toMatch(/-# [\d,]+ more not shown/);
  });

  it("lists the most recently seen offline players first with a live time, then everyone else by name", () => {
    const offline = [player(1, "Alia"), player(2, "Duncan", 9_000_000), player(3, "Irulan"), player(4, "Leto", 10_000_000)];
    expect(splitOffline(offline)).toEqual({ recent: [offline[3], offline[1]], others: [offline[0], offline[2]] });
    const json = JSON.stringify(toJson(buildPlayerListPanel({ online: [], offline, offlineTruncated: false }, config, 0).components));
    expect(json).toContain("### ⚫ Offline (4)\\n**Recently seen**\\nLeto · <t:10000:R>\\nDuncan · <t:9000:R>\\n**Everyone else**\\nAlia, Irulan");
    const many = Array.from({ length: 14 }, (_, index) => player(index, `P${index}`, (index + 1) * 60_000));
    const { recent, others } = splitOffline(many);
    expect(recent).toHaveLength(10);
    expect(recent[0]!.name).toBe("P13");
    expect(others.map((entry) => entry.name)).toEqual(["P0", "P1", "P2", "P3"]);
    const allRecent = JSON.stringify(toJson(buildPlayerListPanel({ online: [], offline: [player(1, "Leto", 10_000_000)], offlineTruncated: false }, config, 0).components));
    expect(allRecent).not.toContain("Everyone else");
  });

  it("leaves hidden characters out of the lists and counts, by name or id without case", () => {
    const snapshot = { online: [player(1, "Paul"), player(2, "Arrakis Control")], offline: [player(3, "Test Alt"), player(4, "Chani")], offlineTruncated: false, generatedAt: 0 };
    const visible = withoutHiddenPlayers(snapshot, new Set(["arrakis control", "4"]));
    expect(visible.online.map((entry) => entry.name)).toEqual(["Paul"]);
    expect(visible.offline?.map((entry) => entry.name)).toEqual(["Test Alt"]);
    expect(withoutHiddenPlayers({ ...snapshot, offline: null }, new Set(["paul"])).offline).toBeNull();
  });

  it("changes its render key only when someone moves between the lists", () => {
    const view: PlayerListView = { online: [player(1, "Paul")], offline: [player(2, "Chani")], offlineTruncated: false };
    const key = playerListRenderKey(view, config);
    expect(playerListRenderKey({ ...view }, config)).toBe(key);
    expect(playerListRenderKey({ online: [], offline: [player(1, "Paul"), player(2, "Chani")], offlineTruncated: false }, config)).not.toBe(key);
    expect(playerListRenderKey(view, { ...config, maxPlayers: 40 })).not.toBe(key);
    expect(playerListRenderKey({ ...view, offline: [player(2, "Chani", 60_000)] }, config)).not.toBe(key);
  });

  it("translates its own lines", () => {
    expect(translate("de", "## Player activity")).toBe("## Spieleraktivität");
    expect(translate("de", "🟢 **2 players online** · 1 player offline · 60 player slots · Last change <t:5:R>")).toBe("🟢 **2 Spieler online** · 1 Spieler offline · 60 Spielerplätze · Letzte Änderung <t:5:R>");
    expect(translate("de", "### ⚫ Offline (4)\n**Recently seen**\nLeto · <t:10:R>\n**Everyone else**")).toBe("### ⚫ Offline (4)\n**Zuletzt gesehen**\nLeto · <t:10:R>\n**Alle anderen**");
    expect(translate("fr", "-# Live player list · Checked every 2 minutes")).toBe("-# Liste des joueurs en direct · Vérifié toutes les 2 minutes");
    expect(translate("es", "### 🟢 Online now (3)")).toBe("### 🟢 En línea ahora (3)");
  });

  it("never mistakes another message for the live post", () => {
    const components = [{ type: 17, components: [{ type: 10, content: "## Player activity" }, { type: 10, content: "-# Live player list · Checked every 2 minutes" }] }];
    expect(isPlayerListPanel({ components, interaction: null, interactionMetadata: null } as unknown as Message)).toBe(true);
    expect(isPlayerListPanel({ components, interaction: null, interactionMetadata: { id: "1" } } as unknown as Message)).toBe(false);
    expect(isPlayerListPanel({ components: [{ type: 10, content: "## Player activity" }], interaction: null, interactionMetadata: null } as unknown as Message)).toBe(false);
  });
});

describe("live player list check", () => {
  it("posts once, edits only when someone logs in or out, and keeps the post when the offline list fails", async () => {
    const directory = { online: [{ actor_id: 1, character_name: "Paul" }], offline: [{ actor_id: 2, character_name: "Chani" }] as unknown[] };
    const { client, history, send, call } = fakeClient(directory);
    const updateCount = vi.fn().mockResolvedValue("renamed");
    const tick = createPlayerActivityTick(client, config, { updateCount });

    await tick(1_000);
    expect(send).toHaveBeenCalledTimes(1);
    expect(updateCount).toHaveBeenCalledWith(1, 1_000);
    const post = [...history.values()][0]!;
    expect(JSON.stringify(post.components)).toContain("Translate");

    await tick(2_000);
    expect(post.edit).not.toHaveBeenCalled();

    directory.online.push({ actor_id: 2, character_name: "Chani" });
    await tick(3_000);
    expect(post.edit).toHaveBeenCalledTimes(1);
    expect(JSON.stringify(post.components)).toContain("🟢 **2 players online** · 0 players offline · 60 player slots · Last change <t:3:R>");
    expect(updateCount).toHaveBeenLastCalledWith(2, 3_000);

    call.mockImplementation((_method: string, _route: string, options: { query: { status: string } }) => options.query.status === "online"
      ? Promise.resolve({ rows: [], totalCount: 0 })
      : Promise.reject(new Error("timeout")));
    await expect(tick(4_000)).rejects.toThrow("offline player list");
    expect(post.edit).toHaveBeenCalledTimes(1);
    expect(updateCount).toHaveBeenLastCalledWith(0, 4_000);
  });

  it("hides the bot's own character and shows when it saw someone leave", async () => {
    const directory = {
      online: [{ actor_id: 1, character_name: "Paul" }, { actor_id: 9, character_name: "Arrakis Control" }] as unknown[],
      offline: [{ actor_id: 2, character_name: "Chani" }] as unknown[],
    };
    const { client, history } = fakeClient(directory);
    const updateCount = vi.fn().mockResolvedValue("renamed");
    const tick = createPlayerActivityTick(client, { ...config, hiddenPlayers: ["chani"] }, { updateCount });

    await tick(1_000_000);
    const post = [...history.values()][0]!;
    expect(updateCount).toHaveBeenCalledWith(1, 1_000_000);
    expect(JSON.stringify(post.components)).not.toContain("Arrakis Control");
    expect(JSON.stringify(post.components)).not.toContain("Chani");

    directory.online = [];
    directory.offline.push({ actor_id: 1, character_name: "Paul" });
    await tick(2_000_000);
    expect(JSON.stringify(post.components)).toContain("**Recently seen**\\nPaul · <t:2000:R>");

    // The time stays put on later checks; logging back in clears it.
    await tick(3_000_000);
    expect(JSON.stringify(post.components)).toContain("Paul · <t:2000:R>");
    directory.online = [{ actor_id: 1, character_name: "Paul" }];
    await tick(4_000_000);
    expect(JSON.stringify(post.components)).not.toContain("Recently seen");
  });

  it("only renames the count channel when no list channel is set, and does nothing off shard 0", async () => {
    const { client, send } = fakeClient({ online: [], offline: [] });
    const updateCount = vi.fn().mockResolvedValue("unchanged");
    await createPlayerActivityTick(client, { ...config, listChannelId: null, countChannelId: "223456789012345678" }, { updateCount })(1);
    expect(updateCount).toHaveBeenCalledWith(0, 1);
    expect(send).not.toHaveBeenCalled();

    vi.stubEnv("DISCORD_SHARD_ID", "1");
    await createPlayerActivityTick(client, config, { updateCount })(2);
    expect(updateCount).toHaveBeenCalledTimes(1);
  });
});
