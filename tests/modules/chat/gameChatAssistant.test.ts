import { EventEmitter } from "node:events";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { Client } from "discord.js";
import { loadGameChatAiConfig } from "../../../src/infrastructure/config/gameChatAi.js";
import { loadChatBridgeConfig } from "../../../src/infrastructure/config/chatBridge.js";
import { GameChatAssistant, parseGameQuestion, toGameChatText, type GameChatAssistantDeps } from "../../../src/modules/chat/GameChatAssistant.js";
import { DiscordGameChatBridge } from "../../../src/modules/chat/DiscordGameChatBridge.js";
import { encodeMapChat, decodeMapChat, decodeGuildChat, encodeGuildChat, guildChatExchange } from "../../../src/modules/chat/gameChatProtocol.js";
import { listGameGuildIds } from "../../../src/modules/chat/gameGuildIds.js";

const { connect } = vi.hoisted(() => ({ connect: vi.fn() }));
vi.mock("amqplib", () => ({ connect }));
afterEach(() => { vi.clearAllMocks(); });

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
  return { channel, connection };
}

/** A guild chat copy as the survey saw it on chat.intercept. */
function guildCopy(text: string, guildId = "16", funcomId = "Player#1", userId = "5E121CE000000099") {
  const envelope = JSON.parse(encodeGuildChat(funcomId, text).body.toString());
  return { body: Buffer.from(JSON.stringify(envelope)), properties: { type: "text_chat", userId, headers: { redirect_exchange: Buffer.from(`chat.guild.${guildId}`) } } };
}

const config = loadGameChatAiConfig({})!;

function setup(overrides: Partial<GameChatAssistantDeps> = {}, now = { value: 0 }) {
  const answer = vi.fn().mockResolvedValue("The next **Coriolis storm** hits <t:0:R>. 🌪️");
  const say = vi.fn().mockResolvedValue(undefined);
  const mirror = vi.fn().mockResolvedValue(undefined);
  const assistant = new GameChatAssistant(config, {
    answerer: () => ({ answer }),
    guildFor: () => ({ id: "123456789012345678", name: "Arrakis" }),
    playerName: (sender) => Promise.resolve(sender === "Player#1" ? "Desert Walker" : sender),
    say,
    mirror,
    warn: vi.fn(),
    now: () => now.value,
    ...overrides,
  });
  return { assistant, answer, say, mirror, now };
}

describe("game chat AI configuration", () => {
  it("is on by default with the Arrakis trigger and can be turned off", () => {
    expect(config).toEqual({ trigger: "Arrakis", tag: "Arrakis AI", cooldownSeconds: 15, perMapPerMinute: 6, maxLength: 400, guildChat: false, guildIds: [] });
    expect(loadGameChatAiConfig({ GAME_CHAT_AI_GUILD_CHAT: "on", GAME_CHAT_AI_GUILD_IDS: "16, 17 16" })).toMatchObject({ guildChat: true, guildIds: ["16", "17"] });
    expect(() => loadGameChatAiConfig({ GAME_CHAT_AI_GUILD_IDS: "16;drop" })).toThrow("GAME_CHAT_AI_GUILD_IDS");
    expect(loadGameChatAiConfig({ GAME_CHAT_AI: "off" })).toBeUndefined();
    expect(loadGameChatAiConfig({ GAME_CHAT_AI_TRIGGER: "Shai Hulud", GAME_CHAT_AI_TAG: "" })).toMatchObject({ trigger: "Shai Hulud", tag: "" });
    expect(() => loadGameChatAiConfig({ GAME_CHAT_AI: "maybe" })).toThrow("GAME_CHAT_AI");
    expect(() => loadGameChatAiConfig({ GAME_CHAT_AI_TRIGGER: "a(b" })).toThrow("GAME_CHAT_AI_TRIGGER");
    expect(() => loadGameChatAiConfig({ GAME_CHAT_AI_MAX_LENGTH: "10" })).toThrow("GAME_CHAT_AI_MAX_LENGTH");
  });
});

describe("game chat questions", () => {
  it.each([
    ["Arrakis when is the next storm?", "when is the next storm?"],
    ["arrakis, what does a stillsuit do", "what does a stillsuit do"],
    ["@Arrakis: hi", "hi"],
    ["  ARRAKIS?", ""],
    ["Arrakis", ""],
  ])("reads %j as a question", (text, question) => {
    expect(parseGameQuestion(text, "Arrakis")).toBe(question);
  });

  it.each(["Arrakisian spice", "I love Arrakis", "hello", "Arrakis2 test"])("ignores %j", (text) => {
    expect(parseGameQuestion(text, "Arrakis")).toBeNull();
  });

  it("turns Discord Markdown into one plain game chat line", () => {
    expect(toGameChatText("**Hi** <@123456789012345678>!\n- one\n- [two](https://example.com) <:spice:123456789012345678> 🌪️ `/chat ask`", 200)).toBe("Hi ! • one • two /chat ask");
    expect(toGameChatText("Storm at <t:0:R>.", 200)).toBe("Storm at 1970-01-01 00:00 UTC.");
    expect(toGameChatText("First sentence here. Second sentence that is long.", 30)).toBe("First sentence here.");
    expect([...toGameChatText("x".repeat(100), 20)]).toHaveLength(20);
  });
});

describe("game chat assistant", () => {
  it("answers in the same map's game chat and mirrors the answer to Discord", async () => {
    const { assistant, answer, say, mirror } = setup();
    await assistant.consider({ kind: "map", map: "HaggaBasin.0" }, { id: "m1", sender: "Player#1", text: "Arrakis when is the next storm?" });
    expect(answer).toHaveBeenCalledWith(expect.objectContaining({ text: "when is the next storm?", userId: "game:Player#1", displayName: "Desert Walker", source: "game", isStaff: false }));
    expect(say).toHaveBeenCalledWith({ kind: "map", map: "HaggaBasin.0" }, "[Arrakis AI] Desert Walker The next Coriolis storm hits 1970-01-01 00:00 UTC.");
    expect(mirror).toHaveBeenCalledWith({ kind: "map", map: "HaggaBasin.0" }, "Arrakis AI", "Desert Walker The next Coriolis storm hits 1970-01-01 00:00 UTC.");
  });

  it("explains itself when only the trigger word is typed", async () => {
    const { assistant, answer, say } = setup();
    await assistant.consider({ kind: "map", map: "HaggaBasin.0" }, { id: "m1", sender: "Player#1", text: "Arrakis" });
    expect(answer).not.toHaveBeenCalled();
    expect(say.mock.calls[0]![1]).toContain('Arrakis when is the next storm?');
  });

  it("ignores other chat, repeats, unbridged maps and a missing chatbot", () => {
    const { assistant } = setup();
    expect(assistant.consider({ kind: "map", map: "HaggaBasin.0" }, { id: "m1", sender: "Player#1", text: "hello all" })).toBeNull();
    expect(setup({ guildFor: () => undefined }).assistant.consider({ kind: "map", map: "X.0" }, { id: "m1", sender: "P", text: "Arrakis hi" })).toBeNull();
    expect(setup({ answerer: () => undefined }).assistant.consider({ kind: "map", map: "X.0" }, { id: "m1", sender: "P", text: "Arrakis hi" })).toBeNull();
    expect(assistant.consider({ kind: "map", map: "HaggaBasin.0" }, { id: "m2", sender: "Player#1", text: "Arrakis hi" })).not.toBeNull();
    expect(assistant.consider({ kind: "map", map: "HaggaBasin.0" }, { id: "m2", sender: "Player#2", text: "Arrakis hi" })).toBeNull();
  });

  it("keeps a per-player cooldown and a per-map limit", async () => {
    const { assistant, say, now } = setup();
    await assistant.consider({ kind: "map", map: "HaggaBasin.0" }, { id: "a", sender: "P1", text: "Arrakis one" });
    expect(assistant.consider({ kind: "map", map: "HaggaBasin.0" }, { id: "b", sender: "P1", text: "Arrakis two" })).toBeNull();
    now.value = 15_000;
    await assistant.consider({ kind: "map", map: "HaggaBasin.0" }, { id: "c", sender: "P1", text: "Arrakis three" });
    for (let index = 0; index < 6; index += 1) await assistant.consider({ kind: "map", map: "HaggaBasin.0" }, { id: `p${index}`, sender: `Other${index}`, text: "Arrakis hi" });
    expect(say).toHaveBeenCalledTimes(6);
    now.value = 80_000;
    expect(assistant.consider({ kind: "map", map: "Survival_1.dim_1" }, { id: "d", sender: "Other9", text: "Arrakis hi" })).not.toBeNull();
  });

  it("does not mirror to Discord when game chat delivery fails", async () => {
    const warn = vi.fn();
    const { assistant, mirror } = setup({ say: vi.fn().mockRejectedValue(new Error("offline")), warn });
    await assistant.consider({ kind: "map", map: "HaggaBasin.0" }, { id: "m1", sender: "Player#1", text: "Arrakis hi" });
    expect(mirror).not.toHaveBeenCalled();
    expect(warn).toHaveBeenCalledOnce();
  });
});

describe("bridge wiring", () => {
  it("relays the question to Discord and hands it to the assistant", async () => {
    const route = { guildId: "123456789012345678", channelId: "234567890123456789", map: "HaggaBasin.0" };
    const bridgeConfig = loadChatBridgeConfig({ RABBITMQ_URL: "amqps://5E121CE000000001:secret@remote.example.com:31982/", CHAT_BRIDGE_FUNCOM_ID: "Admin#0001", CHAT_BRIDGE_ROUTES: JSON.stringify([route]) })!;
    const channel = { isSendable: () => true, guildId: route.guildId, send: vi.fn().mockResolvedValue(undefined) };
    const client = Object.assign(new EventEmitter(), { guilds: { cache: new Map([[route.guildId, { name: "Sietch" }]]) }, channels: { fetch: vi.fn().mockResolvedValue(channel) } });
    const bridge = new DiscordGameChatBridge(client as unknown as Client, bridgeConfig, vi.fn());
    expect(bridge.guildForPlace({ kind: "map", map: "HaggaBasin.0" })).toEqual({ id: route.guildId, name: "Sietch" });
    expect(bridge.guildForPlace({ kind: "map", map: "DeepDesert_1.0" })).toBeUndefined();
    const consider = vi.fn().mockReturnValue(null);
    bridge.attachAssistant({ consider } as unknown as GameChatAssistant);
    await bridge.sendToDiscord("HaggaBasin.0", encodeMapChat("Player#1", "Arrakis hi").body);
    expect(consider).toHaveBeenCalledWith({ kind: "map", map: "HaggaBasin.0" }, expect.objectContaining({ text: "Arrakis hi", sender: "Player#1" }));
    expect(channel.send).toHaveBeenCalledOnce();
    await bridge.sendToDiscord("HaggaBasin.0", encodeMapChat("Admin#0001", "[Arrakis AI] @x hi").body);
    expect(consider).toHaveBeenCalledOnce();
    await bridge.mirrorToDiscord({ kind: "map", map: "HaggaBasin.0" }, "Arrakis AI", "@Player hello");
    expect(channel.send.mock.lastCall?.[0].content).toBe("**Arrakis AI** `Hagga Basin` @Player hello");
    await expect(bridge.sayInGame({ kind: "map", map: "HaggaBasin.0" }, "hi")).rejects.toThrow("offline");
    expect(decodeMapChat(encodeMapChat("Admin#0001", "hi").body)?.text).toBe("hi");
  });
});

describe("guild chat", () => {
  it("decodes only text_chat Guild copies redirected to chat.guild.<id>, and encodes without a sub-channel", () => {
    const copy = guildCopy("Arrakis hi");
    expect(decodeGuildChat(copy.body, copy.properties)).toMatchObject({ guildId: "16", sender: "5E121CE000000099", funcomId: "Player#1", text: "Arrakis hi" });
    expect(decodeGuildChat(copy.body, { ...copy.properties, headers: { redirect_exchange: "chat.proximity" } })).toBeNull();
    expect(decodeGuildChat(copy.body, { ...copy.properties, headers: { redirect_exchange: "chat.guild.16.x" } })).toBeNull();
    expect(decodeGuildChat(copy.body, { ...copy.properties, type: "other" })).toBeNull();
    expect(decodeGuildChat(encodeMapChat("Player#1", "hi").body, copy.properties)).toBeNull();
    const payload = JSON.parse(JSON.parse(encodeGuildChat("Admin#0001", "hi").body.toString()).content);
    expect(payload.m_ChannelType).toBe("Guild");
    expect("m_SubChannelId" in payload).toBe(false);
    expect(payload.m_OriginLocation).toEqual({ X: 0, Y: 0, Z: 0 });
    expect(() => guildChatExchange("16.#")).toThrow();
  });

  it("reads guild IDs from every page of the Console guild list", async () => {
    const call = vi.fn()
      .mockResolvedValueOnce({ rows: [...Array.from({ length: 100 }, (_, index) => ({ guild_id: index + 1 })), { guild_id: "bad id" }] })
      .mockResolvedValueOnce({ rows: [{ guildId: "16" }, { id: 200 }] });
    const ids = await listGameGuildIds({ call });
    expect(ids).toHaveLength(101);
    expect(ids).toContain("200");
    expect(call).toHaveBeenCalledTimes(2);
    await expect(listGameGuildIds({ call: vi.fn().mockResolvedValue("nope") })).rejects.toThrow();
  });

  it("listens to each guild's chat, answers in that guild's chat and never posts guild chat to Discord", async () => {
    const { channel } = mockBroker();
    const route = { guildId: "123456789012345678", channelId: "234567890123456789", map: "HaggaBasin.0" };
    const bridgeConfig = loadChatBridgeConfig({ RABBITMQ_URL: "amqps://5E121CE000000001:secret@remote.example.com:31982/", CHAT_BRIDGE_FUNCOM_ID: "Admin#0001", CHAT_BRIDGE_ROUTES: JSON.stringify([route]) })!;
    const discord = { isSendable: () => true, guildId: route.guildId, send: vi.fn().mockResolvedValue(undefined) };
    const client = Object.assign(new EventEmitter(), { guilds: { cache: new Map([[route.guildId, { name: "Sietch" }]]) }, channels: { fetch: vi.fn().mockResolvedValue(discord) } });
    const bridge = new DiscordGameChatBridge(client as unknown as Client, bridgeConfig, vi.fn());
    const answer = vi.fn().mockResolvedValue("Spice flows.");
    const guildIds = vi.fn().mockResolvedValue(["16", "17"]);
    bridge.attachAssistant(new GameChatAssistant(config, {
      answerer: () => ({ answer }),
      guildFor: (place) => bridge.guildForPlace(place),
      playerName: () => Promise.resolve("Desert Walker"),
      say: (place, text) => bridge.sayInGame(place, text),
      mirror: (place, speaker, text) => bridge.mirrorToDiscord(place, speaker, text),
      warn: vi.fn(),
    }), { guildIds, refreshMs: 600_000 });
    bridge.start();
    await bridge.refreshGuilds();
    await vi.waitFor(() => expect(channel.bindQueue).toHaveBeenCalledWith("amq.gen-test", expect.stringMatching(/^arrakis-chat-filter-/), "", { "x-match": "all", redirect_exchange: "chat.guild.17" }));
    expect(channel.bindQueue).toHaveBeenCalledWith("amq.gen-test", expect.stringMatching(/^arrakis-chat-filter-/), "", { "x-match": "all", redirect_exchange: "chat.guild.16" });

    const own = guildCopy("Arrakis echo", "16", "Admin#0001");
    await bridge.receiveGuildChat("", own.body, own.properties);
    expect(answer).not.toHaveBeenCalled();
    const chatter = guildCopy("lets go farm spice", "16");
    await bridge.receiveGuildChat("", chatter.body, chatter.properties);
    expect(answer).not.toHaveBeenCalled();

    const copy = guildCopy("Arrakis where is the spice?", "16");
    await bridge.receiveGuildChat("", copy.body, copy.properties);
    await vi.waitFor(() => expect(channel.publish).toHaveBeenCalledWith("chat.guild.16", "", expect.any(Buffer), expect.objectContaining({ type: "text_chat", mandatory: true, headers: { redirect_exchange: Buffer.from("chat.guild.16") } }), expect.any(Function)));
    expect(answer).toHaveBeenCalledWith(expect.objectContaining({ text: "where is the spice?", userId: "game:Player#1", channelId: "game:chat.guild.16", guildId: route.guildId }));
    const sent = JSON.parse(JSON.parse(channel.publish.mock.lastCall![2].toString()).content);
    expect(sent).toMatchObject({ m_ChannelType: "Guild", m_FuncomIdFrom: "Admin#0001", m_Message: { m_UnlocalizedMessage: "[Arrakis AI] Desert Walker Spice flows." } });
    expect(discord.send).not.toHaveBeenCalled();

    // An unchanged guild list keeps the listener; a refused list keeps the old one too.
    await bridge.refreshGuilds();
    guildIds.mockRejectedValueOnce(new Error("down"));
    await bridge.refreshGuilds();
    expect(connect).toHaveBeenCalledTimes(2);
    await bridge.stop();
  });
});
