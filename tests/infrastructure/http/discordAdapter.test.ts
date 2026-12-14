import { afterEach, describe, expect, it, vi } from "vitest";
import { container } from "@sapphire/framework";

import { DiscordAdapterClient, DiscordAdapterError, normalizeAdapterToken } from "../../../src/infrastructure/http/discord-adapter/DiscordAdapterClient.js";
import { checkAdapterCredential } from "../../../src/modules/players/linking/adapterCredentialCheck.js";
import { playerUnlinkHandler } from "../../../src/interaction-handlers/players/linking/player-unlink-button.js";
import { playerVerifyHandler } from "../../../src/interaction-handlers/players/linking/player-verify-modal.js";
import {
  ADAPTER_BUSY_MESSAGE,
  ADAPTER_FAILED_MESSAGE,
  ADAPTER_UNAVAILABLE_MESSAGE,
  adapterFailureMessage,
} from "../../../src/support/interactions/adapterFailureReply.js";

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

describe("verification reply validation", () => {
  const verify = (response: Response) => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(response));
    return new DiscordAdapterClient("https://console.example", "token").verifyPlayerLink({ userId: "1" }, "ABC123");
  };

  it("accepts an explicit ok reply and folds character_name into characterName", async () => {
    await expect(verify(jsonResponse(200, { ok: true, message: "Linked", character_name: "  Paul  ", controllerId: 42 })))
      .resolves.toEqual({ ok: true, message: "Linked", characterName: "Paul", controllerId: 42 });
  });

  it.each([
    ["a missing ok", jsonResponse(200, { message: "Linked", characterName: "Paul" })],
    ["a string ok", jsonResponse(200, { ok: "true", characterName: "Paul" })],
    ["an array body", jsonResponse(200, [{ ok: true }])],
    ["a non-JSON body", new Response("<html>ok</html>", { status: 200, headers: { "content-type": "text/html" } })],
    ["an empty 204", new Response(null, { status: 204 })],
  ])("treats %s as a refusal", async (_label, response) => {
    const result = await verify(response);
    expect(result.ok).toBe(false);
    expect(result.message).toMatch(/not accepted/);
  });

  it("uses the Console's own refusal text", async () => {
    await expect(verify(jsonResponse(200, { ok: false, error: "Code expired." }))).resolves.toEqual({ ok: false, message: "Code expired." });
  });

  it.each([["\u0007Paul"], ["x".repeat(65)], [42]])("drops an unusable character name %j", async (characterName) => {
    await expect(verify(jsonResponse(200, { ok: true, characterName }))).resolves.toMatchObject({ ok: true, characterName: null });
  });
});

describe("verify modal", () => {
  const roleId = "123456789012345678";

  function setUp(reply: unknown) {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(jsonResponse(200, reply)));
    vi.stubEnv("LINKED_PLAYER_ROLE_ID", roleId);
    const auditLogger = { playerLinked: vi.fn() };
    Object.assign(container, {
      client: { discordAdapter: new DiscordAdapterClient("https://console.example", "token"), auditLogger },
      logger: { error: vi.fn(), warn: vi.fn(), info: vi.fn(), debug: vi.fn() },
    });
    const member = { roles: { cache: new Map(), add: vi.fn() }, manageable: true, nickname: null, setNickname: vi.fn() };
    const interaction = {
      id: "i", user: { id: "u", username: "u", tag: "u" }, inGuild: () => true, guildId: "g", channelId: "c", customId: "player-verify-modal",
      guild: { members: { fetch: vi.fn().mockResolvedValue(member) } },
      fields: { getTextInputValue: () => " abc123 " },
      deferReply: vi.fn(), editReply: vi.fn(),
    };
    return { auditLogger, member, interaction };
  }

  afterEach(() => vi.unstubAllEnvs());

  // Regression: a reply without ok: true used to answer "Your Dune character has been linked."
  it("does not claim success, grant the role or audit when the reply is not ok", async () => {
    const { auditLogger, member, interaction } = setUp({ message: "Linked" });
    await playerVerifyHandler.execute(interaction as never);
    expect(interaction.editReply).toHaveBeenCalledWith(expect.stringContaining("not accepted"));
    expect(interaction.editReply).not.toHaveBeenCalledWith(expect.stringContaining("has been linked"));
    expect(member.roles.add).not.toHaveBeenCalled();
    expect(auditLogger.playerLinked).not.toHaveBeenCalled();
  });

  it("grants the configured role, sets the nickname and audits on success", async () => {
    const { auditLogger, member, interaction } = setUp({ ok: true, characterName: "Paul", controllerId: 7 });
    await playerVerifyHandler.execute(interaction as never);
    expect(member.roles.add).toHaveBeenCalledWith(roleId, expect.any(String));
    expect(member.setNickname).toHaveBeenCalledWith("Paul", expect.any(String));
    expect(interaction.editReply).toHaveBeenCalledWith("Your Dune character has been linked.");
    expect(auditLogger.playerLinked).toHaveBeenCalledWith(interaction, { characterName: "Paul", controllerId: "7" });
  });

  it("skips a nickname longer than Discord allows", async () => {
    const { member, interaction } = setUp({ ok: true, characterName: "x".repeat(33) });
    await playerVerifyHandler.execute(interaction as never);
    expect(member.setNickname).not.toHaveBeenCalled();
    expect(member.roles.add).toHaveBeenCalled();
  });
});
