import { ChannelType, PermissionFlagsBits, type Client } from "discord.js";
import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from "vitest";

import type { StatCountersConfig } from "../../../../src/infrastructure/config/statCounters.js";
import type { PanelStorage, StoredPanel } from "../../../../src/infrastructure/database/panels/PanelRepository.js";
import { createStatCounterTick, MIN_RENAME_GAP_MS, parseChannelMap, serializeChannelMap, usableConfig } from "../../../../src/modules/community/stat-counters/statCounterDock.js";
import type { StatSources } from "../../../../src/modules/community/stat-counters/statCounterSources.js";

const guildId = "123456789012345678";
const botId = "999999999999999999";
const everyoneId = guildId;

interface FakeChannel {
  id: string;
  name: string;
  type: ChannelType;
  guildId: string;
  parentId: string | null;
  setName: Mock<(name: string) => Promise<unknown>>;
  setParent: Mock<(parent: string) => Promise<unknown>>;
}

function memoryStorage(initial: StoredPanel | null = null): PanelStorage & { row: StoredPanel | null; locked: boolean } {
  const storage = {
    row: initial,
    locked: false,
    withPanel: vi.fn(async (_channelId: string, _key: string, task: (session: { get(): Promise<StoredPanel | null>; save(messageId: string | null, renderKey?: string | null): Promise<void> }) => Promise<void>) => {
      if (storage.locked) return;
      await task({
        get: () => Promise.resolve(storage.row),
        save: (messageId, renderKey = null) => { storage.row = { messageId, renderKey }; return Promise.resolve(); },
      });
    }),
  };
  return storage;
}

function fakeDiscord() {
  let next = 100_000_000_000_000_000n;
  const channels = new Map<string, FakeChannel>();
  const make = (name: string, type: ChannelType, parentId: string | null = null): FakeChannel => {
    const channel: FakeChannel = {
      id: String(next++), name, type, guildId, parentId,
      setName: vi.fn((value: string): Promise<unknown> => { channel.name = value; return Promise.resolve(channel); }),
      setParent: vi.fn((value: string): Promise<unknown> => { channel.parentId = value; return Promise.resolve(channel); }),
    };
    channels.set(channel.id, channel);
    return channel;
  };
  const create = vi.fn().mockImplementation((options: { name: string; type: ChannelType; parent?: string }) => Promise.resolve(make(options.name, options.type, options.parent ?? null)));
  const guild = { id: guildId, preferredLocale: "en-US", roles: { everyone: { id: everyoneId } }, channels: { create } };
  const client = {
    user: { id: botId },
    guilds: { fetch: vi.fn().mockResolvedValue(guild) },
    channels: {
      fetch: vi.fn().mockImplementation((id: string) => {
        const channel = channels.get(id);
        return channel ? Promise.resolve(channel) : Promise.reject(Object.assign(new Error("Unknown Channel"), { code: 10003 }));
      }),
    },
  } as unknown as Client;
  return { client, channels, create, make };
}

function config(overrides: Partial<StatCountersConfig> = {}): StatCountersConfig {
  return { counters: ["members", "players"], guildId, categoryId: null, categoryName: "📊 Server stats", memberGoal: null, timeZone: "UTC", refreshMinutes: 5, maxPlayers: 60, ...overrides };
}

function statSources(members = { value: 100 }, players = { value: 5 }): StatSources {
  return {
    duneApi: { call: vi.fn().mockImplementation(() => Promise.resolve({ rows: Array.from({ length: players.value }, (_, index) => ({ actor_id: index + 1, character_name: `P${index}` })), totalCount: players.value })) },
    fetchGuild: vi.fn().mockImplementation(() => Promise.resolve({ memberCount: members.value, approximateMemberCount: members.value, approximatePresenceCount: 10, premiumSubscriptionCount: 0 })),
  };
}

async function settle(result: Awaited<ReturnType<ReturnType<typeof createStatCounterTick>>>) {
  if (!result) throw new Error("The check was skipped.");
  return (await result.renames).map((outcome) => outcome.status === "fulfilled" ? outcome.value : outcome.reason);
}

beforeEach(() => vi.stubEnv("DISCORD_SHARD_ID", "0"));
afterEach(() => vi.unstubAllEnvs());

describe("stat counter channels", () => {
  it("creates a locked category and one locked voice channel per counter, named with its number, and remembers them", async () => {
    const { client, create } = fakeDiscord();
    const storage = memoryStorage();
    const tick = createStatCounterTick(client, config(), { storage, sources: statSources() });
    expect(await settle(await tick(0))).toEqual(["unchanged", "unchanged"]);

    expect(create).toHaveBeenCalledTimes(3);
    const [category, members, players] = create.mock.calls.map(([options]) => options as { name: string; type: ChannelType; parent?: string; permissionOverwrites: Array<{ id: string; deny?: bigint[]; allow?: bigint[] }> });
    expect(category).toMatchObject({ name: "📊 Server stats", type: ChannelType.GuildCategory, position: 0 });
    expect(members).toMatchObject({ name: "👥 Members: 100", type: ChannelType.GuildVoice });
    expect(players).toMatchObject({ name: "🎮 Players online: 5/60", type: ChannelType.GuildVoice });
    for (const options of [category, members, players]) {
      expect(options.permissionOverwrites).toEqual([
        { id: everyoneId, deny: [PermissionFlagsBits.Connect] },
        { id: botId, allow: [PermissionFlagsBits.ViewChannel, PermissionFlagsBits.Connect, PermissionFlagsBits.ManageChannels] },
      ]);
    }
    const categoryChannel = await (create.mock.results[0]?.value as Promise<FakeChannel>);
    expect(members.parent).toBe(categoryChannel.id);
    expect(storage.row?.messageId).toBe(categoryChannel.id);
    expect(Object.keys(parseChannelMap(storage.row?.renderKey ?? null)).sort()).toEqual(["members", "players"]);

    // A restart reuses the same channels.
    await settle(await createStatCounterTick(client, config(), { storage, sources: statSources() })(60_000));
    expect(create).toHaveBeenCalledTimes(3);
  });

  it("renames only when the number changed, and each channel at most once every 5 minutes", async () => {
    const { client, channels } = fakeDiscord();
    const members = { value: 100 };
    const tick = createStatCounterTick(client, config({ counters: ["members"] }), { storage: memoryStorage(), sources: statSources(members) });
    await settle(await tick(0));
    const channel = [...channels.values()].find((item) => item.type === ChannelType.GuildVoice)!;

    members.value = 101;
    expect(await settle(await tick(60_000))).toEqual(["renamed"]);
    expect(channel.name).toBe("👥 Members: 101");
    members.value = 102;
    expect(await settle(await tick(2 * 60_000))).toEqual(["waiting"]);
    expect(await settle(await tick(60_000 + MIN_RENAME_GAP_MS))).toEqual(["renamed"]);
    expect(channel.name).toBe("👥 Members: 102");
    expect(await settle(await tick(60_000 + 2 * MIN_RENAME_GAP_MS))).toEqual(["unchanged"]);
    expect(channel.setName).toHaveBeenCalledTimes(2);
  });

  it("leaves the channel the live player count renames to that feature", async () => {
    const { client } = fakeDiscord();
    const storage = memoryStorage();
    const players = { value: 5 };
    await settle(await createStatCounterTick(client, config({ counters: ["players"] }), { storage, sources: statSources(undefined, players) })(0));
    const id = parseChannelMap(storage.row?.renderKey ?? null).players as string;
    vi.stubEnv("PLAYER_COUNT_CHANNEL_ID", id);
    players.value = 9;
    const result = await createStatCounterTick(client, config({ counters: ["players"] }), { storage, sources: statSources(undefined, players) })(MIN_RENAME_GAP_MS);
    expect(await result?.renames).toEqual([]);
    vi.unstubAllEnvs();
  });

  it("never queues a second rename of a channel behind a slow one", async () => {
    const { client, channels } = fakeDiscord();
    const members = { value: 100 };
    const tick = createStatCounterTick(client, config({ counters: ["members"] }), { storage: memoryStorage(), sources: statSources(members) });
    await settle(await tick(0));
    const channel = [...channels.values()].find((item) => item.type === ChannelType.GuildVoice)!;
    let finish!: () => void;
    channel.setName.mockImplementationOnce(() => new Promise<void>((resolve) => { finish = resolve; }));
    members.value = 101;
    const slow = await tick(MIN_RENAME_GAP_MS);
    members.value = 102;
    expect(await settle(await tick(3 * MIN_RENAME_GAP_MS))).toEqual(["busy"]);
    finish();
    expect(await settle(slow)).toEqual(["renamed"]);
  });

  it("keeps a counter's last name when its source fails, and marks the server status unknown after two failed reads", async () => {
    const { client, channels } = fakeDiscord();
    const call = vi.fn().mockResolvedValue({ data: { summary: { overall: "READY" } } });
    const sources: StatSources = { duneApi: { call }, fetchGuild: vi.fn() };
    const tick = createStatCounterTick(client, config({ counters: ["status"] }), { storage: memoryStorage(), sources });
    await settle(await tick(0));
    const channel = [...channels.values()].find((item) => item.type === ChannelType.GuildVoice)!;
    expect(channel.name).toBe("🟢 Server online");

    call.mockRejectedValue(new Error("Console down"));
    const first = await tick(MIN_RENAME_GAP_MS);
    expect(first?.failures.map((failure) => failure.source)).toEqual(["status"]);
    expect(await settle(first)).toEqual(["unchanged"]);
    expect(await settle(await tick(2 * MIN_RENAME_GAP_MS))).toEqual(["renamed"]);
    expect(channel.name).toBe("⚪ Server status unknown");
  });

  it("recreates only a channel Discord says is gone, and moves the survivors into a recreated category", async () => {
    const { client, channels, create } = fakeDiscord();
    const storage = memoryStorage();
    await settle(await createStatCounterTick(client, config(), { storage, sources: statSources() })(0));
    const map = parseChannelMap(storage.row?.renderKey ?? null);
    channels.delete(storage.row!.messageId!);
    channels.delete(map.players!);

    await settle(await createStatCounterTick(client, config(), { storage, sources: statSources() })(0));
    expect(create).toHaveBeenCalledTimes(5);
    const newCategory = storage.row!.messageId!;
    expect(channels.get(map.members!)?.setParent).toHaveBeenCalledWith(newCategory, { lockPermissions: true, reason: "Stat counter channels" });
    expect(parseChannelMap(storage.row?.renderKey ?? null).members).toBe(map.members);
    expect(parseChannelMap(storage.row?.renderKey ?? null).players).not.toBe(map.players);
  });

  it("never creates channels when Discord or the database fails for another reason", async () => {
    const { client, create } = fakeDiscord();
    const storage = memoryStorage({ messageId: "555555555555555555", renderKey: serializeChannelMap({}) });
    (client.channels.fetch as ReturnType<typeof vi.fn>).mockRejectedValueOnce(Object.assign(new Error("Missing Access"), { code: 50001 }));
    await expect(createStatCounterTick(client, config(), { storage, sources: statSources() })(0)).rejects.toThrow("Missing Access");
    expect(create).not.toHaveBeenCalled();

    const broken: PanelStorage = { withPanel: vi.fn().mockRejectedValue(new Error("database down")) };
    await expect(createStatCounterTick(client, config(), { storage: broken, sources: statSources() })(0)).rejects.toThrow("database down");
    expect(create).not.toHaveBeenCalled();
  });

  it("uses a configured category and refuses one that isn't a category", async () => {
    const { client, create, make } = fakeDiscord();
    const category = make("Stats", ChannelType.GuildCategory);
    const storage = memoryStorage();
    await settle(await createStatCounterTick(client, config({ categoryId: category.id, counters: ["members"] }), { storage, sources: statSources() })(0));
    expect(create).toHaveBeenCalledTimes(1);
    expect(create.mock.calls[0]?.[0]).toMatchObject({ parent: category.id, type: ChannelType.GuildVoice });

    const text = make("general", ChannelType.GuildText);
    await expect(createStatCounterTick(client, config({ categoryId: text.id }), { storage: memoryStorage(), sources: statSources() })(0)).rejects.toThrow("is not a category");
  });

  it("skips the check while another process holds the lock, on other shards, and without a database", async () => {
    const { client, create } = fakeDiscord();
    const storage = memoryStorage();
    storage.locked = true;
    const result = await createStatCounterTick(client, config(), { storage, sources: statSources() })(0);
    expect(await settle(result)).toEqual([]);
    expect(create).not.toHaveBeenCalled();

    vi.stubEnv("DISCORD_SHARD_ID", "1");
    expect(await createStatCounterTick(client, config(), { storage: memoryStorage(), sources: statSources() })(0)).toBeNull();
    vi.stubEnv("DISCORD_SHARD_ID", "0");
    await expect(createStatCounterTick(client, config(), { sources: statSources() })(0)).rejects.toThrow("DATABASE_URL");
  });

  it("drops counters whose source the bot doesn't have", () => {
    const all = config({ counters: ["time", "status", "players", "messages"] });
    expect(usableConfig({ messageArchive: {}, duneApi: {} } as unknown as Client, all)?.counters).toEqual(["time", "status", "players", "messages"]);
    expect(usableConfig({} as unknown as Client, all)?.counters).toEqual(["time"]);
    expect(usableConfig({} as unknown as Client, config({ counters: ["messages"] }))).toBeNull();
  });

  it("reads stored channel IDs safely", () => {
    expect(parseChannelMap(null)).toEqual({});
    expect(parseChannelMap("not json")).toEqual({});
    expect(parseChannelMap(JSON.stringify({ channels: { members: "123456789012345678", players: "nope", youtube: "123456789012345678" } }))).toEqual({ members: "123456789012345678" });
  });
});
