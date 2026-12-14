import { EventEmitter } from "node:events";
import { describe, expect, it, vi } from "vitest";
import { Collection, DiscordAPIError, type Client } from "discord.js";
import { loadChatBridgeConfig } from "../../../src/infrastructure/config/chatBridge.js";
import { encodeMapChat } from "../../../src/modules/chat/gameChatProtocol.js";
import { DiscordGameChatBridge } from "../../../src/modules/chat/DiscordGameChatBridge.js";
import { RELAY_WEBHOOK_NAME } from "../../../src/modules/chat/ChatRelayWebhooks.js";
import { ChatAvatars } from "../../../src/modules/chat/ChatAvatars.js";
import { relayAvatarUrl, relayFallbackLine, relayWebhookName, relayWebhookText } from "../../../src/modules/chat/chatRelayLook.js";

const route = { guildId: "123456789012345678", channelId: "234567890123456789", map: "HaggaBasin.0" };
const env = { RABBITMQ_URL: "amqps://5E121CE000000001:secret@remote.example.com:31982/", CHAT_BRIDGE_FUNCOM_ID: "Admin#0001", CHAT_BRIDGE_ROUTES: JSON.stringify([route]) };
const botId = "345678901234567890";

function apiError(code: number, status: number): DiscordAPIError {
  return new DiscordAPIError({ code, message: "no" }, code, status, "POST", "/webhooks", {});
}

function setup(options: { webhooks?: string; existing?: boolean; createFails?: boolean } = {}) {
  const hookSend = vi.fn().mockResolvedValue({});
  const hook = { name: RELAY_WEBHOOK_NAME, token: "token", owner: { id: botId }, send: hookSend };
  const send = vi.fn().mockResolvedValue({});
  const fetchWebhooks = vi.fn().mockResolvedValue(new Collection(options.existing ? [["1", hook]] : []));
  const createWebhook = options.createFails ? vi.fn().mockRejectedValue(apiError(50013, 403)) : vi.fn().mockResolvedValue(hook);
  const channel = { id: route.channelId, isSendable: () => true, isThread: () => false, guildId: route.guildId, send, fetchWebhooks, createWebhook };
  const client = Object.assign(new EventEmitter(), {
    user: { id: botId, displayAvatarURL: () => "https://cdn.example/bot.png" },
    guilds: { cache: new Map([[route.guildId, {}]]) },
    channels: { fetch: vi.fn().mockResolvedValue(channel) },
  });
  const info = vi.fn();
  const config = loadChatBridgeConfig({ ...env, ...(options.webhooks ? { CHAT_BRIDGE_WEBHOOKS: options.webhooks } : {}) })!;
  const bridge = new DiscordGameChatBridge(client as unknown as Client, config, vi.fn(), info, undefined, (sender) => Promise.resolve(sender === "Keane#1" ? "Keane" : sender));
  return { bridge, hookSend, send, fetchWebhooks, createWebhook, info };
}

describe("chat relay look", () => {
  it("names a line after the player and the chat it came from", () => {
    expect(relayWebhookName("Keane", "Hagga Basin")).toBe("Keane · Hagga Basin");
    expect(relayWebhookName("  Desert\nWalker ", "Hagga Basin · Proximity")).toBe("Desert Walker · Hagga Basin · Proximity");
    expect(relayWebhookName("x".repeat(90), "Proximity")).toBe(`${"x".repeat(40)} · Proximity`);
    expect(relayWebhookName("DiscordFan", "Hagga Basin")).toBeUndefined();
  });

  it("gives each player a stable default avatar", () => {
    expect(relayAvatarUrl("Keane")).toBe(relayAvatarUrl("keane"));
    expect(relayAvatarUrl("Keane")).toMatch(/^https:\/\/cdn\.discordapp\.com\/embed\/avatars\/[0-5]\.png$/);
  });

  it("escapes and clips text", () => {
    expect(relayWebhookText("**hi**")).toBe("\\*\\*hi\\*\\*");
    expect(relayWebhookText("a".repeat(2_100))).toHaveLength(2_000);
    expect(relayFallbackLine("Kee`ne", "Hagga `Basin", "hi")).toBe("**Kee\\`ne** `Hagga 'Basin` hi");
  });

  it("posts as the player through one bridge webhook, reused per channel", async () => {
    const { bridge, hookSend, send, createWebhook } = setup();
    await bridge.sendToDiscord(route.map, encodeMapChat("Keane#1", "g2g *see* ya").body);
    await bridge.sendToDiscord(route.map, encodeMapChat("Keane#1", "back later").body);
    expect(createWebhook).toHaveBeenCalledTimes(1);
    expect(createWebhook.mock.calls[0][0]).toMatchObject({ name: RELAY_WEBHOOK_NAME });
    expect(send).not.toHaveBeenCalled();
    expect(hookSend.mock.calls[0][0]).toEqual({ content: "g2g \\*see\\* ya", username: "Keane · Hagga Basin", avatarURL: relayAvatarUrl("Keane"), allowedMentions: { parse: [] } });
  });

  it("uses the player's remembered Dune icon when icons are attached", async () => {
    const { bridge, hookSend } = setup();
    const assign = vi.fn().mockResolvedValue(42);
    bridge.attachAvatars(new ChatAvatars({ initialize: vi.fn(), assign }, "https://dash.example.com"));
    await bridge.sendToDiscord(route.map, encodeMapChat("Keane#1", "hi").body);
    expect(assign).toHaveBeenCalledWith("Keane#1", 120);
    expect(hookSend.mock.calls[0][0].avatarURL).toBe("https://dash.example.com/api/assets/chat-avatars/042.png");
  });

  it("reuses the bot's existing bridge webhook", async () => {
    const { bridge, hookSend, createWebhook } = setup({ existing: true });
    await bridge.sendToDiscord(route.map, encodeMapChat("Keane#1", "hi").body);
    expect(createWebhook).not.toHaveBeenCalled();
    expect(hookSend).toHaveBeenCalledTimes(1);
  });

  it("falls back to plain bot lines without Manage Webhooks, and logs it once", async () => {
    const { bridge, send, createWebhook, info } = setup({ createFails: true });
    await bridge.sendToDiscord(route.map, encodeMapChat("Keane#1", "hi").body);
    await bridge.sendToDiscord(route.map, encodeMapChat("Keane#1", "again").body);
    expect(createWebhook).toHaveBeenCalledTimes(1);
    expect(send.mock.calls.map(([message]) => message.content)).toEqual(["**Keane** `Hagga Basin` hi", "**Keane** `Hagga Basin` again"]);
    expect(info.mock.calls.flat().filter((line) => String(line).includes("Manage Webhooks"))).toHaveLength(1);
  });

  it("posts a plain line when Discord refuses the webhook post, but never after a server error", async () => {
    const refused = setup({ existing: true });
    refused.hookSend.mockRejectedValueOnce(apiError(50035, 400));
    await refused.bridge.sendToDiscord(route.map, encodeMapChat("Keane#1", "hi").body);
    expect(refused.send).toHaveBeenCalledTimes(1);
    const broken = setup({ existing: true });
    broken.hookSend.mockRejectedValueOnce(apiError(0, 503));
    await expect(broken.bridge.sendToDiscord(route.map, encodeMapChat("Keane#1", "hi").body)).rejects.toThrow("destinations failed");
    expect(broken.send).not.toHaveBeenCalled();
  });

  it("keeps plain bot lines when CHAT_BRIDGE_WEBHOOKS is off", async () => {
    const { bridge, send, fetchWebhooks } = setup({ webhooks: "off" });
    await bridge.sendToDiscord(route.map, encodeMapChat("Keane#1", "hi").body);
    expect(fetchWebhooks).not.toHaveBeenCalled();
    expect(send.mock.calls[0][0].content).toBe("**Keane** `Hagga Basin` hi");
  });
});
