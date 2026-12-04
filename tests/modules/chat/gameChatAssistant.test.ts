import { EventEmitter } from "node:events";
import { describe, expect, it, vi } from "vitest";
import type { Client } from "discord.js";
import { loadGameChatAiConfig } from "../../../src/infrastructure/config/gameChatAi";
import { loadChatBridgeConfig } from "../../../src/infrastructure/config/chatBridge";
import { GameChatAssistant, parseGameQuestion, toGameChatText, type GameChatAssistantDeps } from "../../../src/modules/chat/GameChatAssistant";
import { DiscordGameChatBridge } from "../../../src/modules/chat/DiscordGameChatBridge";
import { encodeMapChat, decodeMapChat } from "../../../src/modules/chat/gameChatProtocol";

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
    expect(config).toEqual({ trigger: "Arrakis", tag: "Arrakis AI", cooldownSeconds: 15, perMapPerMinute: 6, maxLength: 400 });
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
    await assistant.consider("HaggaBasin.0", { id: "m1", sender: "Player#1", text: "Arrakis when is the next storm?" });
    expect(answer).toHaveBeenCalledWith(expect.objectContaining({ text: "when is the next storm?", userId: "game:Player#1", displayName: "Desert Walker", source: "game", isStaff: false }));
    expect(say).toHaveBeenCalledWith("HaggaBasin.0", "[Arrakis AI] @Desert Walker The next Coriolis storm hits 1970-01-01 00:00 UTC.");
    expect(mirror).toHaveBeenCalledWith("HaggaBasin.0", "Arrakis AI", "@Desert Walker The next Coriolis storm hits 1970-01-01 00:00 UTC.");
  });

  it("explains itself when only the trigger word is typed", async () => {
    const { assistant, answer, say } = setup();
    await assistant.consider("HaggaBasin.0", { id: "m1", sender: "Player#1", text: "Arrakis" });
    expect(answer).not.toHaveBeenCalled();
    expect(say.mock.calls[0]![1]).toContain('Arrakis when is the next storm?');
  });

  it("ignores other chat, repeats, unbridged maps and a missing chatbot", () => {
    const { assistant } = setup();
    expect(assistant.consider("HaggaBasin.0", { id: "m1", sender: "Player#1", text: "hello all" })).toBeNull();
    expect(setup({ guildFor: () => undefined }).assistant.consider("X.0", { id: "m1", sender: "P", text: "Arrakis hi" })).toBeNull();
    expect(setup({ answerer: () => undefined }).assistant.consider("X.0", { id: "m1", sender: "P", text: "Arrakis hi" })).toBeNull();
    expect(assistant.consider("HaggaBasin.0", { id: "m2", sender: "Player#1", text: "Arrakis hi" })).not.toBeNull();
    expect(assistant.consider("HaggaBasin.0", { id: "m2", sender: "Player#2", text: "Arrakis hi" })).toBeNull();
  });

  it("keeps a per-player cooldown and a per-map limit", async () => {
    const { assistant, say, now } = setup();
    await assistant.consider("HaggaBasin.0", { id: "a", sender: "P1", text: "Arrakis one" });
    expect(assistant.consider("HaggaBasin.0", { id: "b", sender: "P1", text: "Arrakis two" })).toBeNull();
    now.value = 15_000;
    await assistant.consider("HaggaBasin.0", { id: "c", sender: "P1", text: "Arrakis three" });
    for (let index = 0; index < 6; index += 1) await assistant.consider("HaggaBasin.0", { id: `p${index}`, sender: `Other${index}`, text: "Arrakis hi" });
    expect(say).toHaveBeenCalledTimes(6);
    now.value = 80_000;
    expect(assistant.consider("Survival_1.dim_1", { id: "d", sender: "Other9", text: "Arrakis hi" })).not.toBeNull();
  });

  it("does not mirror to Discord when game chat delivery fails", async () => {
    const warn = vi.fn();
    const { assistant, mirror } = setup({ say: vi.fn().mockRejectedValue(new Error("offline")), warn });
    await assistant.consider("HaggaBasin.0", { id: "m1", sender: "Player#1", text: "Arrakis hi" });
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
    expect(bridge.guildForMap("HaggaBasin.0")).toEqual({ id: route.guildId, name: "Sietch" });
    expect(bridge.guildForMap("DeepDesert_1.0")).toBeUndefined();
    const consider = vi.fn().mockReturnValue(null);
    bridge.attachAssistant({ consider } as unknown as GameChatAssistant);
    await bridge.sendToDiscord("HaggaBasin.0", encodeMapChat("Player#1", "Arrakis hi").body);
    expect(consider).toHaveBeenCalledWith("HaggaBasin.0", expect.objectContaining({ text: "Arrakis hi", sender: "Player#1" }));
    expect(channel.send).toHaveBeenCalledOnce();
    await bridge.sendToDiscord("HaggaBasin.0", encodeMapChat("Admin#0001", "[Arrakis AI] @x hi").body);
    expect(consider).toHaveBeenCalledOnce();
    await bridge.mirrorToDiscord("HaggaBasin.0", "Arrakis AI", "@Player hello");
    expect(channel.send.mock.lastCall?.[0].content).toBe("**[Hagga Basin] Arrakis AI:** @Player hello");
    await expect(bridge.sayInGame("HaggaBasin.0", "hi")).rejects.toThrow("offline");
    expect(decodeMapChat(encodeMapChat("Admin#0001", "hi").body)?.text).toBe("hi");
  });
});
