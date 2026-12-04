import { afterEach, describe, expect, it, vi } from "vitest";
import { container } from "@sapphire/framework";

import { DiscordAdapterClient, DiscordAdapterError, normalizeAdapterToken } from "../../../src/infrastructure/http/discord-adapter/DiscordAdapterClient";
import { checkAdapterCredential } from "../../../src/modules/players/linking/adapterCredentialCheck";
import { playerUnlinkHandler } from "../../../src/interaction-handlers/players/linking/player-unlink-button";
import {
  ADAPTER_BUSY_MESSAGE,
  ADAPTER_FAILED_MESSAGE,
  ADAPTER_UNAVAILABLE_MESSAGE,
  adapterFailureMessage,
} from "../../../src/support/interactions/adapterFailureReply";

const rejected = { ok: false, code: "invalid_bot_token", error: "Invalid adapter credential." };

function jsonResponse(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("adapter token", () => {
  it.each([
    ["secret", "secret"],
    ["  secret\n", "secret"],
    ['"secret"', "secret"],
    ["'secret'", "secret"],
    ["Bearer secret", "secret"],
    ['" Bearer secret "', "secret"],
  ])("sends %j as the bare token", async (configured, sent) => {
    const fetchMock = vi.fn().mockResolvedValue(jsonResponse(200, { ok: true }));
    vi.stubGlobal("fetch", fetchMock);
    expect(normalizeAdapterToken(configured)).toBe(sent);
    await new DiscordAdapterClient("https://console.example", configured).unlinkPlayer({ userId: "1" });
    expect(fetchMock.mock.calls[0][1].headers.Authorization).toBe(`Bearer ${sent}`);
  });

  it("refuses a token that is only quotes or a Bearer prefix", () => {
    expect(() => new DiscordAdapterClient("https://console.example", '""')).toThrow(/ADAPTER_TOKEN/);
  });
});

describe("startup credential check", () => {
  it("warns with the exact setting to fix when the Console rejects the token", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(jsonResponse(401, rejected)));
    const logger = { info: vi.fn(), warn: vi.fn() };
    await checkAdapterCredential(new DiscordAdapterClient("https://console.example", "wrong"), logger);
    expect(logger.warn).toHaveBeenCalledWith(expect.stringContaining("HTTP 401 invalid_bot_token"));
    expect(logger.warn).toHaveBeenCalledWith(expect.stringContaining("DUNE_DISCORD_ADAPTER_TOKEN"));
  });

  it("uses the health route with GET and no body", async () => {
    const fetchMock = vi.fn().mockResolvedValue(jsonResponse(200, { ok: true }));
    vi.stubGlobal("fetch", fetchMock);
    const logger = { info: vi.fn(), warn: vi.fn() };
    await checkAdapterCredential(new DiscordAdapterClient("https://console.example", "right"), logger);
    const [url, init] = fetchMock.mock.calls[0];
    expect(String(url)).toBe("https://console.example/api/integrations/discord/health");
    expect(init.method).toBe("GET");
    expect(init.body).toBeUndefined();
    expect(logger.info).toHaveBeenCalled();
    expect(logger.warn).not.toHaveBeenCalled();
  });
});

describe("member-facing adapter failures", () => {
  it.each([
    [401, rejected, ADAPTER_UNAVAILABLE_MESSAGE],
    [404, { code: "adapter_disabled" }, ADAPTER_UNAVAILABLE_MESSAGE],
    [503, { code: "bot_token_not_configured" }, ADAPTER_UNAVAILABLE_MESSAGE],
    [503, { code: "database_unavailable" }, ADAPTER_BUSY_MESSAGE],
    [0, null, ADAPTER_BUSY_MESSAGE],
    [400, { code: "bad_request" }, ADAPTER_FAILED_MESSAGE],
  ])("HTTP %i %j reads as a friendly message", (status, details, message) => {
    expect(adapterFailureMessage(new DiscordAdapterError("x", status, details))).toBe(message);
  });

  it("leaves other errors to the global handler", () => {
    expect(adapterFailureMessage(new Error("boom"))).toBeNull();
  });

  it("answers the deferred unlink button instead of leaving it hanging", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(jsonResponse(401, rejected)));
    const auditLogger = { playerUnlinked: vi.fn() };
    const error = vi.fn();
    Object.assign(container, {
      client: { discordAdapter: new DiscordAdapterClient("https://console.example", "wrong"), auditLogger },
      logger: { error, warn: vi.fn(), info: vi.fn(), debug: vi.fn() },
    });
    const interaction = {
      id: "i", user: { id: "u", username: "u" }, inGuild: () => false, guildId: "g", channelId: "c", customId: "player-unlink",
      deferReply: vi.fn(), editReply: vi.fn(),
    };
    await playerUnlinkHandler.execute(interaction as never);
    expect(interaction.editReply).toHaveBeenCalledWith({ content: ADAPTER_UNAVAILABLE_MESSAGE });
    expect(auditLogger.playerUnlinked).not.toHaveBeenCalled();
  });
});
