import { EventEmitter } from "node:events";
import type { Pool } from "pg";
import { ChannelType, PermissionFlagsBits, type Client, type Guild, type Message } from "discord.js";
import { afterEach, describe, expect, it, vi } from "vitest";

import { loadChatBridgeConfig } from "../../../src/infrastructure/config/chatBridge.js";
import { loadGuildChatChannelsConfig, type GuildChatChannelsConfig } from "../../../src/infrastructure/config/guildChatChannels.js";
import { GuildChatChannelRepository, type GuildChatChannel } from "../../../src/infrastructure/database/chat/GuildChatChannelRepository.js";
import type { ManagedGuildRole } from "../../../src/infrastructure/database/roles/GuildRoleRepository.js";
import { DiscordGameChatBridge, type GuildChatChannels } from "../../../src/modules/chat/DiscordGameChatBridge.js";
import { encodeGuildChat } from "../../../src/modules/chat/gameChatProtocol.js";
import { GuildChatChannelService } from "../../../src/modules/chat/guild-channels/GuildChatChannelService.js";
import { guildChatChannelName, planGuildChatChannels } from "../../../src/modules/chat/guild-channels/guildChatChannelPlan.js";

const { connect } = vi.hoisted(() => ({ connect: vi.fn() }));
vi.mock("amqplib", () => ({ connect }));
afterEach(() => { vi.clearAllMocks(); });

const GUILD = "123456789012345678";
const ROLE_16 = "700000000000000016";
const ROLE_17 = "700000000000000017";
const BOT = "900000000000000009";

function mockBroker() {
  const channel = Object.assign(new EventEmitter(), {
    checkExchange: vi.fn().mockResolvedValue({}), assertExchange: vi.fn().mockResolvedValue({}), bindExchange: vi.fn().mockResolvedValue({}), assertQueue: vi.fn().mockResolvedValue({ queue: "amq.gen-test" }),
    bindQueue: vi.fn().mockResolvedValue({}), prefetch: vi.fn().mockResolvedValue({}), consume: vi.fn().mockResolvedValue({}),
    publish: vi.fn().mockImplementation((_exchange, _key, _body, _options, callback) => { callback(null); return true; }),
    ack: vi.fn(), nack: vi.fn(),
  });
  const connection = Object.assign(new EventEmitter(), {
    createConfirmChannel: vi.fn().mockResolvedValue(channel),
    close: vi.fn().mockImplementation(() => { connection.emit("close"); return Promise.resolve(); }),
  });
  connect.mockResolvedValue(connection);
  return { channel };
}

function guildCopy(text: string, guildId = "16", funcomId = "Player#1") {
  const envelope = JSON.parse(encodeGuildChat(funcomId, text).body.toString());
  return { body: Buffer.from(JSON.stringify(envelope)), properties: { type: "text_chat", userId: "5E121CE000000099", headers: { redirect_exchange: Buffer.from(`chat.guild.${guildId}`) } } };
}

describe("guild chat channels config (#81)", () => {
  it("is off by default, needs guild roles when on, and checks the category", () => {
    expect(loadGuildChatChannelsConfig({})).toEqual({ mode: "off", categoryId: undefined, categoryName: "༺・🛡️ GUILDS・༻", emoji: "🛡️" });
    expect(loadGuildChatChannelsConfig({ GUILD_CHAT_CHANNELS: "on", GUILD_ROLES: "on", GUILD_CHAT_CATEGORY_ID: "800000000000000008" })).toMatchObject({ mode: "on", categoryId: "800000000000000008" });
    expect(loadGuildChatChannelsConfig({ GUILD_CHAT_CATEGORY_NAME: "none", GUILD_ROLES_EMOJI: "off" })).toMatchObject({ categoryName: null, emoji: null });
    expect(() => loadGuildChatChannelsConfig({ GUILD_CHAT_CATEGORY_NAME: "x".repeat(101) })).toThrow(/GUILD_CHAT_CATEGORY_NAME/);
    expect(loadGuildChatChannelsConfig({ GUILD_CHAT_CHANNELS: "remove" }).mode).toBe("remove");
    expect(() => loadGuildChatChannelsConfig({ GUILD_CHAT_CHANNELS: "on" })).toThrow(/GUILD_ROLES=on/);
    expect(() => loadGuildChatChannelsConfig({ GUILD_CHAT_CHANNELS: "maybe" })).toThrow(/on, off or remove/);
    expect(() => loadGuildChatChannelsConfig({ GUILD_CHAT_CATEGORY_ID: "chat" })).toThrow(/category ID/);
  });
});

describe("guild chat channel plan (#81)", () => {
  it("names channels after the guild", () => {
    expect(guildChatChannelName("House Atréides Elite")).toBe("guild-house-atreides-elite");
    expect(guildChatChannelName("★★★")).toBe("guild-chat");
    expect(guildChatChannelName("x".repeat(200)).length).toBeLessThanOrEqual(100);
    expect(guildChatChannelName("🛡️・House Atréides Elite", "🛡️")).toBe("🛡️・house-atreides-elite");
    expect(guildChatChannelName("House Atréides Elite", "🛡️")).toBe("🛡️・house-atreides-elite");
    expect(guildChatChannelName("🛡️・★★★", "🛡️")).toBe("🛡️・guild");
  });

  it("creates for new guild roles, keeps live ones and removes channels of gone guilds", () => {
    const roles: ManagedGuildRole[] = [{ gameGuildId: "16", roleId: ROLE_16, name: "Sietch" }, { gameGuildId: "17", roleId: ROLE_17, name: "Fremen" }, { gameGuildId: "18", roleId: "missing", name: "Lost" }];
    const channels: GuildChatChannel[] = [{ gameGuildId: "16", channelId: "c16" }, { gameGuildId: "99", channelId: "c99" }];
    const plan = planGuildChatChannels(roles, channels, (id) => id !== "missing");
    expect(plan.create.map((role) => role.gameGuildId)).toEqual(["17"]);
    expect(plan.keep.map((entry) => entry.channel.channelId)).toEqual(["c16"]);
    expect(plan.remove).toEqual([{ gameGuildId: "99", channelId: "c99" }]);
  });
});

describe("guild chat channel storage (#81)", () => {
  it("creates its table and records each guild's channel once", async () => {
    const query = vi.fn().mockResolvedValueOnce({ rows: [] }).mockResolvedValueOnce({ rows: [], rowCount: 1 }).mockResolvedValueOnce({ rows: [{ game_guild_id: "16", channel_id: "c16" }] });
    const storage = new GuildChatChannelRepository({ query } as unknown as Pool);
    await storage.initialize();
    expect(query.mock.calls[0]![0]).toContain("CREATE TABLE IF NOT EXISTS bot_guild_chat_channels");
    expect(await storage.save(GUILD, { gameGuildId: "16", channelId: "c16" })).toBe(true);
    expect(query.mock.calls[1]![0]).toContain("ON CONFLICT DO NOTHING");
    expect(await storage.list(GUILD)).toEqual([{ gameGuildId: "16", channelId: "c16" }]);
  });
});

function memoryStorage(initial: GuildChatChannel[] = []) {
  const rows = [...initial];
  return {
    rows,
    initialize: vi.fn(() => Promise.resolve()),
    list: vi.fn(() => Promise.resolve(rows.map((row) => ({ ...row })))),
    save: vi.fn((_guild: string, row: GuildChatChannel) => {
      if (rows.some((entry) => entry.gameGuildId === row.gameGuildId)) return Promise.resolve(false);
      rows.push(row);
      return Promise.resolve(true);
    }),
    forget: vi.fn((_guild: string, gameGuildId: string) => {
      const index = rows.findIndex((row) => row.gameGuildId === gameGuildId);
      if (index >= 0) rows.splice(index, 1);
      return Promise.resolve();
    }),
  };
}

function fakeChannel(id: string, name: string, roleIds: string[], parentId: string | null = null, rawPosition = 0, type: ChannelType = ChannelType.GuildText) {
  return {
    id, name, type, parentId, rawPosition,
    setParent: vi.fn(function (this: { parentId: string | null }, next: string) { this.parentId = next; return Promise.resolve(this); }),
    setName: vi.fn(function (this: { name: string }, next: string) { this.name = next; return Promise.resolve(this); }),
    delete: vi.fn(() => Promise.resolve()),
    permissionOverwrites: { cache: new Map(roleIds.map((roleId) => [roleId, {}])), edit: vi.fn(() => Promise.resolve()) },
  };
}

function fakeGuild(existing: ReturnType<typeof fakeChannel>[] = []) {
  const channels = new Map(existing.map((channel) => [channel.id, channel]));
  let next = 1;
  const remove = (id: string) => channels.delete(id);
  for (const channel of existing) channel.delete.mockImplementation(() => { remove(channel.id); return Promise.resolve(); });
  const guild = {
    id: GUILD,
    roles: { everyone: { id: GUILD }, cache: new Map([[ROLE_16, {}], [ROLE_17, {}]]) },
    members: { me: { permissions: { has: () => true } } },
    channels: {
      cache: channels,
      // New channels go to the bottom of their category, as in Discord.
      create: vi.fn((options: { name: string; parent?: string; type?: ChannelType }) => {
        const siblings = [...channels.values()].filter((entry) => entry.parentId === (options.parent ?? null));
        const channel = fakeChannel(`new-${next++}`, options.name, [], options.parent ?? null, siblings.length, options.type ?? ChannelType.GuildText);
        channel.delete.mockImplementation(() => { remove(channel.id); return Promise.resolve(); });
        channels.set(channel.id, channel);
        return Promise.resolve(channel);
      }),
      setPositions: vi.fn((updates: Array<{ channel: string; position: number }>) => {
        for (const update of updates) channels.get(update.channel)!.rawPosition = update.position;
        return Promise.resolve();
      }),
      fetch: vi.fn((id: string) => {
        const channel = channels.get(id);
        return channel ? Promise.resolve(channel) : Promise.reject(Object.assign(new Error("Unknown Channel"), { code: 10003 }));
      }),
    },
  };
  return { guild, channels };
}

function roleStorage(roles: ManagedGuildRole[]) {
  const layout = new Map<string, string>();
  return {
    layoutRows: layout,
    initialize: vi.fn(() => Promise.resolve()),
    list: () => Promise.resolve(roles),
    layout: vi.fn((_g: string, kind: string) => Promise.resolve(layout.get(kind) ?? null)),
    saveLayout: vi.fn((_g: string, kind: string, id: string) => { layout.set(kind, id); return Promise.resolve(); }),
    forgetLayout: vi.fn((_g: string, kind: string) => { layout.delete(kind); return Promise.resolve(); }),
  };
}

type Look = Partial<Pick<GuildChatChannelsConfig, "categoryId" | "categoryName" | "emoji">>;

/** The older tests run unstyled in staff's category; the look tests pass their own settings. */
function service(storage: ReturnType<typeof memoryStorage>, roles: ManagedGuildRole[], mode: "on" | "remove" = "on", look: Look = {}, roleRows = roleStorage(roles)) {
  const onChange = vi.fn();
  const client = { user: { id: BOT }, guilds: { cache: new Map() } } as unknown as Client;
  const svc = new GuildChatChannelService(client, { mode, categoryId: "800000000000000008", categoryName: null, emoji: null, ...look }, {
    storage, roles: roleRows, log: { info: vi.fn(), warn: vi.fn() }, onChange,
  });
  return { svc, onChange, roleRows };
}

describe("guild chat channel service (#81)", () => {
  const roles: ManagedGuildRole[] = [{ gameGuildId: "16", roleId: ROLE_16, name: "Sietch Tabr" }, { gameGuildId: "17", roleId: ROLE_17, name: "Fremen" }];

  it("creates a private channel per guild role, visible only to the role and the bot", async () => {
    const storage = memoryStorage();
    const { guild } = fakeGuild();
    const { svc, onChange } = service(storage, roles);
    const result = await svc.run(guild as unknown as Guild);
    expect(result).toMatchObject({ status: "done", created: 2 });
    const options = guild.channels.create.mock.calls[0]![0] as unknown as { name: string; parent: string; permissionOverwrites: { id: string; allow?: bigint[]; deny?: bigint[] }[] };
    expect(options).toMatchObject({ name: "guild-sietch-tabr", parent: "800000000000000008", type: ChannelType.GuildText });
    expect(options.permissionOverwrites[0]).toEqual({ id: GUILD, deny: [PermissionFlagsBits.ViewChannel] });
    expect(options.permissionOverwrites.map((entry) => entry.id)).toEqual([GUILD, ROLE_16, BOT]);
    expect(storage.rows.map((row) => row.gameGuildId)).toEqual(["16", "17"]);
    expect(svc.routeForGameGuild("16")).toEqual({ guildId: GUILD, channelId: "new-1", gameGuildId: "16", roleId: ROLE_16 });
    expect(svc.routeForChannel("new-2")?.gameGuildId).toBe("17");
    expect(svc.gameGuildIds().sort()).toEqual(["16", "17"]);
    expect(onChange).toHaveBeenCalledTimes(1);
  });

  it("renames a channel with its guild, regives a recreated role, recreates a deleted channel and removes gone guilds", async () => {
    const kept = fakeChannel("c16", "guild-old-name", ["700000000000000099"]);
    const orphan = fakeChannel("c99", "guild-gone", []);
    const storage = memoryStorage([{ gameGuildId: "16", channelId: "c16" }, { gameGuildId: "17", channelId: "deleted" }, { gameGuildId: "99", channelId: "c99" }]);
    const { guild } = fakeGuild([kept, orphan]);
    const result = await service(storage, roles).svc.run(guild as unknown as Guild);
    expect(result).toMatchObject({ renamed: 1, deleted: 1, created: 1 });
    expect(kept.name).toBe("guild-sietch-tabr");
    expect(kept.permissionOverwrites.edit).toHaveBeenCalledWith(ROLE_16, { ViewChannel: true, SendMessages: true, ReadMessageHistory: true }, expect.anything());
    expect(orphan.delete).toHaveBeenCalled();
    expect(storage.rows.map((row) => row.gameGuildId).sort()).toEqual(["16", "17"]);
    expect(storage.rows.find((row) => row.gameGuildId === "17")?.channelId).toBe("new-1");
  });

  it("never deletes on a read failure, and removes a channel it could not record", async () => {
    const storage = memoryStorage([{ gameGuildId: "99", channelId: "c99" }]);
    const { guild } = fakeGuild();
    guild.channels.fetch.mockRejectedValueOnce(Object.assign(new Error("Missing Access"), { code: 50001 }));
    storage.save.mockResolvedValue(false);
    const result = await service(storage, roles).svc.run(guild as unknown as Guild);
    expect(result).toMatchObject({ deleted: 0, created: 0 });
    expect(storage.rows).toEqual([{ gameGuildId: "99", channelId: "c99" }]);
    const created = await Promise.all(guild.channels.create.mock.results.map((entry) => entry.value as Promise<ReturnType<typeof fakeChannel>>));
    for (const channel of created) expect(channel.delete).toHaveBeenCalled();
  });

  it("deletes every channel it made in remove mode", async () => {
    const one = fakeChannel("c16", "guild-sietch-tabr", [ROLE_16]);
    const storage = memoryStorage([{ gameGuildId: "16", channelId: "c16" }, { gameGuildId: "17", channelId: "already-gone" }]);
    const { guild } = fakeGuild([one]);
    const { svc } = service(storage, roles, "remove");
    expect(await svc.run(guild as unknown as Guild)).toMatchObject({ deleted: 2 });
    expect(one.delete).toHaveBeenCalled();
    expect(storage.rows).toEqual([]);
    expect(svc.gameGuildIds()).toEqual([]);
  });
});

describe("guild chat channels look", () => {
  const styled: Look = { categoryId: undefined, categoryName: "༺・🛡️ GUILDS・༻", emoji: "🛡️" };
  const roles: ManagedGuildRole[] = [{ gameGuildId: "16", roleId: ROLE_16, name: "🛡️・Sietch Tabr" }, { gameGuildId: "17", roleId: ROLE_17, name: "🛡️・Fremen" }];
  const order = (channels: Map<string, ReturnType<typeof fakeChannel>>, parent: string) =>
    [...channels.values()].filter((channel) => channel.parentId === parent).sort((a, b) => a.rawPosition - b.rawPosition).map((channel) => channel.name);

  it("makes its own hidden category, names channels in the server's style and keeps them A–Z", async () => {
    const storage = memoryStorage();
    const { guild, channels } = fakeGuild();
    const { svc, roleRows } = service(storage, roles, "on", styled);
    const result = await svc.run(guild as unknown as Guild);
    expect(result).toMatchObject({ created: 2, sorted: true, pending: 0 });
    const category = guild.channels.create.mock.calls[0]![0] as unknown as { name: string; type: ChannelType; permissionOverwrites: { id: string; deny?: bigint[] }[] };
    expect(category).toMatchObject({ name: "༺・🛡️ GUILDS・༻", type: ChannelType.GuildCategory });
    expect(category.permissionOverwrites[0]).toEqual({ id: GUILD, deny: [PermissionFlagsBits.ViewChannel] });
    const categoryId = roleRows.layoutRows.get("chat-category")!;
    expect(order(channels, categoryId)).toEqual(["🛡️・fremen", "🛡️・sietch-tabr"]);
    expect(guild.channels.create).toHaveBeenCalledWith(expect.objectContaining({ topic: expect.stringContaining("for Sietch Tabr.") }));

    // A second pass changes nothing.
    guild.channels.create.mockClear();
    guild.channels.setPositions.mockClear();
    expect(await svc.run(guild as unknown as Guild)).toMatchObject({ created: 0, renamed: 0, moved: 0, sorted: false });
    expect(guild.channels.create).not.toHaveBeenCalled();
    expect(guild.channels.setPositions).not.toHaveBeenCalled();
  });

  it("moves older channels from outside any category into it, leaves staff's channels and placements alone", async () => {
    const categoryId = "800000000000000001";
    const category = fakeChannel(categoryId, "༺・🛡️ GUILDS・༻", [], null, 5, ChannelType.GuildCategory);
    const old = fakeChannel("c16", "guild-sietch-tabr", [ROLE_16], null, 3);
    const staffRules = fakeChannel("rules", "📜・guild-rules", [], categoryId, 0);
    const fremen = fakeChannel("c17", "🛡️・fremen", [ROLE_17], "other-category", 3);
    const storage = memoryStorage([{ gameGuildId: "16", channelId: "c16" }, { gameGuildId: "17", channelId: "c17" }]);
    const rows = roleStorage(roles);
    rows.layoutRows.set("chat-category", categoryId);
    const { guild, channels } = fakeGuild([category, old, staffRules, fremen]);
    const result = await service(storage, roles, "on", styled, rows).svc.run(guild as unknown as Guild);
    expect(result).toMatchObject({ moved: 1, renamed: 1, created: 0 });
    expect(old.setParent).toHaveBeenCalledWith(categoryId, expect.objectContaining({ lockPermissions: false }));
    expect(fremen.setParent).not.toHaveBeenCalled();
    expect(order(channels, categoryId)).toEqual(["📜・guild-rules", "🛡️・sietch-tabr"]);
    expect(guild.channels.create).not.toHaveBeenCalled();
  });

  it("sorts its channels among the places they hold without moving staff's channels", async () => {
    const storage = memoryStorage([{ gameGuildId: "16", channelId: "c16" }, { gameGuildId: "17", channelId: "c17" }]);
    const { guild, channels } = fakeGuild([
      fakeChannel("info", "📌・guild-info", [], "800000000000000008", 0),
      fakeChannel("c16", "🛡️・sietch-tabr", [ROLE_16], "800000000000000008", 1),
      fakeChannel("c17", "🛡️・fremen", [ROLE_17], "800000000000000008", 2),
    ]);
    const result = await service(storage, roles, "on", { emoji: "🛡️" }).svc.run(guild as unknown as Guild);
    expect(result.sorted).toBe(true);
    expect(guild.channels.setPositions).toHaveBeenCalledWith([{ channel: "c17", position: 1 }, { channel: "c16", position: 2 }]);
    expect(order(channels, "800000000000000008")).toEqual(["📌・guild-info", "🛡️・fremen", "🛡️・sietch-tabr"]);
  });

  it("makes the category again only after Discord says it is gone, never on a read failure", async () => {
    const storage = memoryStorage([{ gameGuildId: "16", channelId: "c16" }]);
    const rows = roleStorage([roles[0]!]);
    rows.layoutRows.set("chat-category", "800000000000000001");
    const { guild } = fakeGuild([fakeChannel("c16", "🛡️・sietch-tabr", [ROLE_16], null, 0)]);
    guild.channels.fetch.mockRejectedValueOnce(Object.assign(new Error("Missing Access"), { code: 50001 }));
    const result = await service(storage, [roles[0]!], "on", styled, rows).svc.run(guild as unknown as Guild);
    expect(result).toMatchObject({ moved: 0, created: 0 });
    expect(result.pending).toBeGreaterThan(0);
    expect(guild.channels.create).not.toHaveBeenCalled();
    expect(rows.layoutRows.get("chat-category")).toBe("800000000000000001");

    // Now Discord answers 10003: a new category is made and the channel moves in.
    expect(await service(storage, [roles[0]!], "on", styled, rows).svc.run(guild as unknown as Guild)).toMatchObject({ moved: 1 });
    expect(guild.channels.create).toHaveBeenCalledWith(expect.objectContaining({ type: ChannelType.GuildCategory }));
    expect(rows.layoutRows.get("chat-category")).toBe("new-1");
  });

  it("removes its own category in remove mode once it is empty, and keeps it while staff channels are inside", async () => {
    const categoryId = "800000000000000001";
    const rows = roleStorage(roles);
    rows.layoutRows.set("chat-category", categoryId);
    const staffChannel = fakeChannel("mine", "staff-notes", [], categoryId, 0);
    const { guild, channels } = fakeGuild([fakeChannel(categoryId, "༺・🛡️ GUILDS・༻", [], null, 5, ChannelType.GuildCategory), fakeChannel("c16", "🛡️・sietch-tabr", [ROLE_16], categoryId, 1), staffChannel]);
    const storage = memoryStorage([{ gameGuildId: "16", channelId: "c16" }]);
    const { svc } = service(storage, roles, "remove", styled, rows);
    expect(await svc.run(guild as unknown as Guild)).toMatchObject({ deleted: 1 });
    expect(channels.has(categoryId)).toBe(true);
    channels.delete("mine");
    await svc.run(guild as unknown as Guild);
    expect(channels.has(categoryId)).toBe(false);
    expect(rows.layoutRows.has("chat-category")).toBe(false);
  });
});

describe("guild chat relay (#81)", () => {
  const route = { guildId: GUILD, channelId: "234567890123456789", map: "HaggaBasin.0" };
  const bridgeConfig = () => loadChatBridgeConfig({ RABBITMQ_URL: "amqps://5E121CE000000001:secret@remote.example.com:31982/", CHAT_BRIDGE_FUNCOM_ID: "Admin#0001", CHAT_BRIDGE_ROUTES: JSON.stringify([route]), CHAT_BRIDGE_WEBHOOKS: "off" })!;
  const channels: GuildChatChannels = {
    gameGuildIds: () => ["16"],
    routeForGameGuild: (id) => (id === "16" ? { guildId: GUILD, channelId: "guild-16" } : undefined),
    routeForChannel: (id) => (id === "guild-16" ? { guildId: GUILD, gameGuildId: "16", roleId: ROLE_16 } : undefined),
  };

  function setup() {
    const { channel } = mockBroker();
    const discord = { isSendable: () => true, guildId: GUILD, send: vi.fn().mockResolvedValue(undefined) };
    const client = Object.assign(new EventEmitter(), { guilds: { cache: new Map([[GUILD, { name: "Sietch" }]]) }, channels: { fetch: vi.fn().mockResolvedValue(discord) } });
    const bridge = new DiscordGameChatBridge(client as unknown as Client, bridgeConfig(), vi.fn(), vi.fn(), undefined, (sender) => Promise.resolve(sender === "Player#1" ? "Desert Walker" : sender));
    bridge.attachGuildChannels(channels);
    return { bridge, channel, discord, client };
  }

  function discordMessage(roles: string[], content = "on my way") {
    return {
      id: "m1", guildId: GUILD, channelId: "guild-16", content, webhookId: null, system: false,
      author: { id: "u1", bot: false, username: "chani" },
      member: { displayName: "Chani", roles: { cache: new Map(roles.map((id) => [id, {}])) } },
      reply: vi.fn().mockResolvedValue(undefined),
    } as unknown as Message & { reply: ReturnType<typeof vi.fn> };
  }

  it("listens to guilds with a channel without the game chat AI, and relays their chat into it", async () => {
    const { bridge, channel, discord, client } = setup();
    bridge.start();
    await bridge.refreshGuilds();
    await vi.waitFor(() => expect(channel.bindQueue).toHaveBeenCalledWith("amq.gen-test", expect.stringMatching(/^arrakis-chat-filter-/), "", { "x-match": "all", redirect_exchange: "chat.guild.16" }));
    const copy = guildCopy("spice at the shield wall", "16");
    await bridge.receiveGuildChat("", copy.body, copy.properties);
    expect(client.channels.fetch).toHaveBeenCalledWith("guild-16");
    expect(discord.send).toHaveBeenCalledWith({ content: expect.stringContaining("spice at the shield wall"), allowedMentions: { parse: [] } });
    expect(JSON.stringify(discord.send.mock.calls[0])).toContain("Desert Walker");

    const other = guildCopy("not ours", "17");
    await bridge.receiveGuildChat("", other.body, other.properties);
    const own = guildCopy("echo", "16", "Admin#0001");
    await bridge.receiveGuildChat("", own.body, own.properties);
    expect(discord.send).toHaveBeenCalledTimes(1);
    await bridge.stop();
  });

  it("sends a guild member's Discord message to the guild's game chat, and nobody else's", async () => {
    const { bridge, channel } = setup();
    bridge.start();
    await bridge.refreshGuilds();
    await vi.waitFor(() => expect(channel.bindQueue).toHaveBeenCalledWith("amq.gen-test", expect.stringMatching(/^arrakis-chat-filter-/), "", { "x-match": "all", redirect_exchange: "chat.guild.16" }));

    const outsider = discordMessage([]);
    await bridge.sendToGame(outsider);
    expect(channel.publish).not.toHaveBeenCalled();

    const member = discordMessage([ROLE_16]);
    await bridge.sendToGame(member);
    expect(member.reply).not.toHaveBeenCalled();
    expect(channel.publish).toHaveBeenCalledWith("chat.guild.16", "", expect.any(Buffer), expect.objectContaining({ type: "text_chat", headers: { redirect_exchange: Buffer.from("chat.guild.16") } }), expect.any(Function));
    const sent = JSON.parse(JSON.parse(channel.publish.mock.lastCall![2].toString()).content);
    expect(sent).toMatchObject({ m_ChannelType: "Guild", m_Message: { m_UnlocalizedMessage: "[Discord] Chani: on my way" } });
    await bridge.stop();
  });

  it("tells the member when the guild chat listener is not up yet", async () => {
    const { bridge } = setup();
    const message = discordMessage([ROLE_16]);
    await bridge.sendToGame(message);
    expect(message.reply).toHaveBeenCalledWith(expect.objectContaining({ content: expect.stringContaining("guild's game chat") }));
  });
});
