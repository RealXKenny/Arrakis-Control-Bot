import { EventEmitter } from "node:events";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { Client, Message } from "discord.js";

import { loadChatBridgeConfig } from "../../../src/infrastructure/config/chatBridge.js";
import type { ChatRelaySettingsStorage } from "../../../src/infrastructure/database/chat/ChatRelaySettingsRepository.js";
import { DiscordGameChatBridge } from "../../../src/modules/chat/DiscordGameChatBridge.js";
import { encodeMapChat, decodeMapChat } from "../../../src/modules/chat/gameChatProtocol.js";
import { ChatRelaySettings } from "../../../src/modules/chat/relay-settings/ChatRelaySettings.js";
import { describeRelay, relayFilter, resolveRelaySetting, type RelayChannelSetting } from "../../../src/modules/chat/relay-settings/relaySettings.js";

const { connect } = vi.hoisted(() => ({ connect: vi.fn() }));
vi.mock("amqplib", () => ({ connect }));

const guildId = "123456789012345678";
const mapChannel = "234567890123456789";
const otherMapChannel = "345678901234567890";
const proximityChannel = "456789012345678901";
const base = { guildId, channelId: mapChannel };
const all = { map: true, proximity: true, toGame: true };

afterEach(() => { vi.useRealTimers(); vi.clearAllMocks(); });

describe("relay choices", () => {
  it("lets every channel without a saved choice relay everything", () => {
    const filter = relayFilter([{ ...base, map: false, proximity: true, toGame: true }]);
    expect(filter.allows(mapChannel, "map")).toBe(false);
    expect(filter.allows(mapChannel, "proximity")).toBe(true);
    expect(filter.allows(otherMapChannel, "map")).toBe(true);
    expect(filter.allows(otherMapChannel, "toGame")).toBe(true);
  });

  it("keeps omitted choices from the current setting, or on", () => {
    expect(resolveRelaySetting(base, all, null, { toGame: false })).toEqual({ setting: { ...base, map: true, proximity: true, toGame: false } });
    const current: RelayChannelSetting = { ...base, map: true, proximity: false, toGame: false };
    expect(resolveRelaySetting(base, all, current, { map: null, proximity: true })).toEqual({ setting: { ...base, map: true, proximity: true, toGame: false } });
  });

  it("never stores on for a kind the routes don't carry", () => {
    const mapOnly = { map: true, proximity: false, toGame: true };
    expect(resolveRelaySetting(base, mapOnly, null, {})).toEqual({ setting: { ...base, map: true, proximity: false, toGame: true } });
    expect(resolveRelaySetting(base, mapOnly, null, { proximity: true })).toEqual({ error: expect.stringContaining("Proximity chat can't be turned on here") });
    expect(resolveRelaySetting(base, { map: false, proximity: true, toGame: false }, null, { toGame: true })).toEqual({ error: expect.stringContaining("Discord to game") });
  });

  it("refuses channels that are not bridge channels and settings that turn everything off", () => {
    expect(resolveRelaySetting(base, { map: false, proximity: false, toGame: false }, null, { map: false })).toEqual({ error: expect.stringContaining("not a chat bridge channel") });
    expect(resolveRelaySetting(base, all, null, { map: false, proximity: false, toGame: false })).toEqual({ error: expect.stringContaining("turn everything off") });
    expect(resolveRelaySetting(base, { map: false, proximity: true, toGame: false }, null, { proximity: false })).toEqual({ error: expect.stringContaining("turn everything off") });
  });

  it("describes only what the channel's routes can carry", () => {
    const filter = relayFilter([{ ...base, map: true, proximity: false, toGame: false }]);
    expect(describeRelay(mapChannel, all, filter)).toBe(`<#${mapChannel}> · Map chat on · Proximity chat off · Discord to game off`);
    expect(describeRelay(proximityChannel, { map: false, proximity: true, toGame: false }, filter)).toBe(`<#${proximityChannel}> · Proximity chat on`);
  });
});

interface MemoryStorage extends ChatRelaySettingsStorage {
  rows: RelayChannelSetting[];
  initialize: ReturnType<typeof vi.fn<ChatRelaySettingsStorage["initialize"]>>;
  all: ReturnType<typeof vi.fn<ChatRelaySettingsStorage["all"]>>;
  save: ReturnType<typeof vi.fn<ChatRelaySettingsStorage["save"]>>;
  reset: ReturnType<typeof vi.fn<ChatRelaySettingsStorage["reset"]>>;
}

function memoryStorage(rows: RelayChannelSetting[] = []): MemoryStorage {
  const storage: MemoryStorage = {
    rows,
    initialize: vi.fn<ChatRelaySettingsStorage["initialize"]>(() => Promise.resolve()),
    all: vi.fn<ChatRelaySettingsStorage["all"]>(() => Promise.resolve(storage.rows.map((row) => ({ ...row })))),
    save: vi.fn<ChatRelaySettingsStorage["save"]>((setting) => {
      storage.rows = [...storage.rows.filter((row) => row.channelId !== setting.channelId), setting];
      return Promise.resolve();
    }),
    reset: vi.fn<ChatRelaySettingsStorage["reset"]>((_guild, channelId) => {
      const before = storage.rows.length;
      storage.rows = storage.rows.filter((row) => row.channelId !== channelId);
      return Promise.resolve(storage.rows.length < before);
    }),
  };
  return storage;
}

describe("ChatRelaySettings", () => {
  it("relays everything until the first read, then follows saved rows", async () => {
    const storage = memoryStorage([{ ...base, map: false, proximity: true, toGame: true }]);
    const settings = new ChatRelaySettings(storage, { warn: vi.fn() });
    expect(settings.allows(mapChannel, "map")).toBe(true);
    await settings.initialize();
    expect(storage.initialize).toHaveBeenCalledOnce();
    expect(settings.allows(mapChannel, "map")).toBe(false);
    expect(settings.get(mapChannel)).toMatchObject({ map: false });
    expect(settings.list(guildId)).toHaveLength(1);
    expect(settings.list("999999999999999999")).toEqual([]);
  });

  it("applies a save and a reset at once", async () => {
    const storage = memoryStorage();
    const settings = new ChatRelaySettings(storage, { warn: vi.fn() });
    await settings.initialize();
    await settings.save({ ...base, map: true, proximity: true, toGame: false }, "staff-1");
    expect(storage.save).toHaveBeenCalledWith(expect.objectContaining({ toGame: false }), "staff-1");
    expect(settings.allows(mapChannel, "toGame")).toBe(false);
    await expect(settings.reset(guildId, mapChannel)).resolves.toBe(true);
    expect(settings.allows(mapChannel, "toGame")).toBe(true);
    await expect(settings.reset(guildId, mapChannel)).resolves.toBe(false);
  });

  it("reloads every five minutes, keeps the last settings when a reload fails, and stops", async () => {
    vi.useFakeTimers();
    const storage = memoryStorage();
    const warn = vi.fn();
    const settings = new ChatRelaySettings(storage, { warn });
    await settings.initialize();
    settings.start();
    settings.start();
    storage.rows = [{ ...base, map: false, proximity: true, toGame: true }];
    await vi.advanceTimersByTimeAsync(5 * 60_000);
    expect(settings.allows(mapChannel, "map")).toBe(false);
    storage.all.mockRejectedValueOnce(new Error("database down"));
    await vi.advanceTimersByTimeAsync(5 * 60_000);
    expect(warn).toHaveBeenCalledWith("Unable to reload the game chat relay settings.", expect.any(Error));
    expect(settings.allows(mapChannel, "map")).toBe(false);
    settings.stop();
    const reads = storage.all.mock.calls.length;
    await vi.advanceTimersByTimeAsync(10 * 60_000);
    expect(storage.all.mock.calls.length).toBe(reads);
  });
});

function mockBroker() {
  const channel = Object.assign(new EventEmitter(), {
    checkExchange: vi.fn().mockResolvedValue({}), assertExchange: vi.fn().mockResolvedValue({}), bindExchange: vi.fn().mockResolvedValue({}), assertQueue: vi.fn().mockResolvedValue({ queue: "amq.gen-test" }),
    bindQueue: vi.fn().mockResolvedValue({}), prefetch: vi.fn().mockResolvedValue({}), consume: vi.fn().mockResolvedValue({}),
    publish: vi.fn().mockImplementation((_exchange: string, _key: string, _body: Buffer, _options: unknown, callback: (error: Error | null) => void) => { callback(null); return true; }),
    ack: vi.fn(), nack: vi.fn(),
  });
  const connection = Object.assign(new EventEmitter(), {
    createConfirmChannel: vi.fn().mockResolvedValue(channel),
    close: vi.fn().mockImplementation(() => { connection.emit("close"); return Promise.resolve(); }),
  });
  connect.mockResolvedValue(connection);
  return { channel };
}

function proximityBody(text: string): Buffer {
  const envelope = JSON.parse(encodeMapChat("Player#1234", text).body.toString());
  const payload = JSON.parse(envelope.content);
  payload.m_ChannelType = "Proximity";
  return Buffer.from(JSON.stringify({ Type: "TextChat", content: JSON.stringify(payload) }));
}

/** A bridge with two map channels for Hagga Basin and optional proximity settings; `sent` lists channel id + text. */
function setupBridge(extraEnv: Record<string, string> = {}) {
  const routes = [{ guildId, channelId: mapChannel, map: "HaggaBasin.0" }, { guildId, channelId: otherMapChannel, map: "HaggaBasin.0" }];
  const config = loadChatBridgeConfig({ RABBITMQ_URL: "amqps://5E121CE000000001:secret@remote.example.com:31982/", CHAT_BRIDGE_FUNCOM_ID: "Admin#0001", CHAT_BRIDGE_ROUTES: JSON.stringify(routes), ...extraEnv })!;
  const sent: [string, string][] = [];
  const fetch = vi.fn((channelId: string) => Promise.resolve({ isSendable: () => true, guildId, send: (message: { content: string }) => { sent.push([channelId, message.content]); return Promise.resolve({}); } }));
  const client = Object.assign(new EventEmitter(), { guilds: { cache: new Map([[guildId, {}]]) }, channels: { fetch } });
  const bridge = new DiscordGameChatBridge(client as unknown as Client, config, vi.fn(), vi.fn(), undefined, (sender) => Promise.resolve(sender));
  return { bridge, sent };
}

describe("chat bridge relay choices", () => {
  it("knows what each channel's routes can carry", () => {
    const dedicated = JSON.stringify([{ guildId, channelId: proximityChannel }]);
    expect(setupBridge().bridge.relayCapabilities(mapChannel)).toEqual({ map: true, proximity: false, toGame: true });
    expect(setupBridge({ CHAT_BRIDGE_PROXIMITY: "on" }).bridge.relayCapabilities(mapChannel)).toEqual(all);
    const withDedicated = setupBridge({ CHAT_BRIDGE_PROXIMITY_ROUTES: dedicated }).bridge;
    expect(withDedicated.relayCapabilities(mapChannel)).toEqual({ map: true, proximity: false, toGame: true });
    expect(withDedicated.relayCapabilities(proximityChannel)).toEqual({ map: false, proximity: true, toGame: false });
    expect(withDedicated.relayCapabilities("999999999999999999")).toEqual({ map: false, proximity: false, toGame: false });
  });

  it("relays everything when no settings are attached", async () => {
    const { bridge, sent } = setupBridge({ CHAT_BRIDGE_PROXIMITY: "on" });
    await bridge.sendToDiscord("HaggaBasin.0", encodeMapChat("Player#1234", "map hello").body);
    await bridge.sendToDiscord("HaggaBasin.0", proximityBody("psst"));
    expect(sent.map(([channelId]) => channelId).sort()).toEqual([mapChannel, mapChannel, otherMapChannel, otherMapChannel].sort());
  });

  it("skips map chat and proximity chat per channel", async () => {
    const { bridge, sent } = setupBridge({ CHAT_BRIDGE_PROXIMITY: "on" });
    bridge.attachRelaySettings(relayFilter([
      { guildId, channelId: mapChannel, map: false, proximity: true, toGame: true },
      { guildId, channelId: otherMapChannel, map: true, proximity: false, toGame: true },
    ]));
    await bridge.sendToDiscord("HaggaBasin.0", encodeMapChat("Player#1234", "map hello").body);
    await bridge.sendToDiscord("HaggaBasin.0", proximityBody("psst"));
    expect(sent).toEqual([
      [otherMapChannel, expect.stringContaining("map hello")],
      [mapChannel, expect.stringContaining("psst")],
    ]);
  });

  it("filters the game chat AI's map replies the same way", async () => {
    const { bridge, sent } = setupBridge();
    bridge.attachRelaySettings(relayFilter([{ guildId, channelId: mapChannel, map: false, proximity: false, toGame: true }]));
    await bridge.mirrorToDiscord({ kind: "map", map: "HaggaBasin.0" }, "The Oracle", "Spice flows.");
    expect(sent.map(([channelId]) => channelId)).toEqual([otherMapChannel]);
  });

  it("keeps Discord-to-game per channel", async () => {
    const { channel } = mockBroker();
    const { bridge } = setupBridge();
    bridge.attachRelaySettings(relayFilter([{ guildId, channelId: mapChannel, map: true, proximity: false, toGame: false }]));
    bridge.start();
    await vi.waitFor(() => expect(channel.consume).toHaveBeenCalled());
    const message = (channelId: string, content: string) => ({ id: "567890123456789012", guildId, channelId, content, author: { bot: false, username: "Kenny" }, reply: vi.fn().mockResolvedValue({}) }) as unknown as Message;
    await bridge.sendToGame(message(mapChannel, "not sent"));
    expect(channel.publish).not.toHaveBeenCalled();
    await bridge.sendToGame(message(otherMapChannel, "sent"));
    expect(decodeMapChat(channel.publish.mock.calls[0][2] as Buffer)?.text).toBe("[Discord] Kenny: sent");
    await bridge.stop();
  });
});
