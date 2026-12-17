import { EventEmitter } from "node:events";
import type { Pool } from "pg";
import { ChannelType, PermissionFlagsBits, type Client, type Guild, type Message } from "discord.js";
import { afterEach, describe, expect, it, vi } from "vitest";

import { loadChatBridgeConfig } from "../../../src/infrastructure/config/chatBridge.js";
import { loadGuildChatChannelsConfig } from "../../../src/infrastructure/config/guildChatChannels.js";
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
    expect(loadGuildChatChannelsConfig({})).toEqual({ mode: "off", categoryId: undefined });
    expect(loadGuildChatChannelsConfig({ GUILD_CHAT_CHANNELS: "on", GUILD_ROLES: "on", GUILD_CHAT_CATEGORY_ID: "800000000000000008" })).toEqual({ mode: "on", categoryId: "800000000000000008" });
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

function fakeChannel(id: string, name: string, roleIds: string[]) {
  return {
    id, name, type: ChannelType.GuildText,
    setName: vi.fn(function (this: { name: string }, next: string) { this.name = next; return Promise.resolve(this); }),
    delete: vi.fn(() => Promise.resolve()),
    permissionOverwrites: { cache: new Map(roleIds.map((roleId) => [roleId, {}])), edit: vi.fn(() => Promise.resolve()) },
  };
}

function fakeGuild(existing: ReturnType<typeof fakeChannel>[] = []) {
  const channels = new Map(existing.map((channel) => [channel.id, channel]));
  let next = 1;
  const guild = {
    id: GUILD,
    roles: { everyone: { id: GUILD }, cache: new Map([[ROLE_16, {}], [ROLE_17, {}]]) },
    members: { me: { permissions: { has: () => true } } },
    channels: {
      create: vi.fn((options: { name: string }) => {
        const channel = fakeChannel(`new-${next++}`, options.name, []);
        channels.set(channel.id, channel);
        return Promise.resolve(channel);
      }),
      fetch: vi.fn((id: string) => {
        const channel = channels.get(id);
        return channel ? Promise.resolve(channel) : Promise.reject(Object.assign(new Error("Unknown Channel"), { code: 10003 }));
      }),
    },
  };
  return { guild, channels };
}

function service(storage: ReturnType<typeof memoryStorage>, roles: ManagedGuildRole[], mode: "on" | "remove" = "on") {
  const onChange = vi.fn();
  const client = { user: { id: BOT }, guilds: { cache: new Map() } } as unknown as Client;
  const svc = new GuildChatChannelService(client, { mode, categoryId: "800000000000000008" }, {
    storage, roles: { list: () => Promise.resolve(roles) }, log: { info: vi.fn(), warn: vi.fn() }, onChange,
  });
  return { svc, onChange };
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
