import { Collection, type Client, type Message } from "discord.js";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { PlayerActivityConfig } from "../../../../src/infrastructure/config/playerActivity";
import {
  buildPlayerListPanel,
  createPlayerActivityTick,
  isPlayerListPanel,
  joinNames,
  playerListRenderKey,
  type PlayerListView,
} from "../../../../src/modules/players/activity/playerListPanel";
import { DISCORD_LIMITS, countComponents, countDisplayableText } from "../../../../src/shared/discord/discordLimits";
import { translate } from "../../../../src/shared/i18n/botPhrases";
import { createPanelStorage } from "../../../helpers/panelStorage";

const listChannelId = "123456789012345678";
const config: PlayerActivityConfig = { listChannelId, countChannelId: null, refreshMinutes: 2, maxPlayers: 60, countChannelName: null };
const player = (id: number, name: string) => ({ key: `id:${id}`, name });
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
  const client = { panelStorage: createPanelStorage(), user: { id: "bot" }, duneApi: { call }, channels: { fetch: vi.fn().mockResolvedValue(channel) } } as unknown as Client;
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

  it("shows the online count out of the server's slots and both lists", () => {
    const view: PlayerListView = { online: [player(1, "Paul"), player(2, "Chani")], offline: [player(3, "Jessica")], offlineTruncated: false };
    const json = JSON.stringify(toJson(buildPlayerListPanel(view, config, 5_000).components));
    expect(json).toContain("## Player activity");
    expect(json).toContain("**2 of 60 players online** · 1 players offline · Last change <t:5:R>");
    expect(json).toContain("### Online now (2)\\nPaul, Chani");
    expect(json).toContain("### Offline (1)\\nJessica");
    expect(json).toContain("-# Live player list · Checked every 2 minutes");
    const empty = JSON.stringify(toJson(buildPlayerListPanel({ online: [], offline: [], offlineTruncated: true }, config, 0).components));
    expect(empty).toContain("Nobody is online right now.");
    expect(empty).toContain("### Offline (0+)");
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
  });

  it("changes its render key only when someone moves between the lists", () => {
    const view: PlayerListView = { online: [player(1, "Paul")], offline: [player(2, "Chani")], offlineTruncated: false };
    const key = playerListRenderKey(view, config);
    expect(playerListRenderKey({ ...view }, config)).toBe(key);
    expect(playerListRenderKey({ online: [], offline: [player(1, "Paul"), player(2, "Chani")], offlineTruncated: false }, config)).not.toBe(key);
    expect(playerListRenderKey(view, { ...config, maxPlayers: 40 })).not.toBe(key);
  });

  it("translates its own lines", () => {
    expect(translate("de", "## Player activity")).toBe("## Spieleraktivität");
    expect(translate("de", "**2 of 60 players online** · 1 players offline · Last change <t:5:R>")).toBe("**2 von 60 Spielern online** · 1 Spieler offline · Letzte Änderung <t:5:R>");
    expect(translate("fr", "-# Live player list · Checked every 2 minutes")).toBe("-# Liste des joueurs en direct · Vérifié toutes les 2 minutes");
    expect(translate("es", "### Online now (3)")).toBe("### En línea ahora (3)");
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
    expect(JSON.stringify(post.components)).toContain("**2 of 60 players online** · 0 players offline · Last change <t:3:R>");
    expect(updateCount).toHaveBeenLastCalledWith(2, 3_000);

    call.mockImplementation((_method: string, _route: string, options: { query: { status: string } }) => options.query.status === "online"
      ? Promise.resolve({ rows: [], totalCount: 0 })
      : Promise.reject(new Error("timeout")));
    await expect(tick(4_000)).rejects.toThrow("offline player list");
    expect(post.edit).toHaveBeenCalledTimes(1);
    expect(updateCount).toHaveBeenLastCalledWith(0, 4_000);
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
