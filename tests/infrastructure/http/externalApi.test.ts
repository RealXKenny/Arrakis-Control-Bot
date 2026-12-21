import { afterEach, describe, expect, it, vi } from "vitest";

import { ConvoyClient } from "../../../src/infrastructure/http/convoy/ConvoyClient.js";
import { DuneConsoleClient } from "../../../src/infrastructure/http/dune-console/DuneConsoleClient.js";
import { DiscordAdapterClient } from "../../../src/infrastructure/http/discord-adapter/DiscordAdapterClient.js";
import { ENDPOINT_CATALOG, loadEndpointCatalog, resolveRoute } from "../../../src/infrastructure/http/dune-console/endpointCatalog.js";

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("external API clients", () => {
  it("ships the complete Dune endpoint catalog without external reference files", () => {
    const loadedCatalog = loadEndpointCatalog();

    expect(ENDPOINT_CATALOG).toHaveLength(360);
    expect(Object.isFrozen(ENDPOINT_CATALOG)).toBe(true);
    expect(loadedCatalog).toEqual(ENDPOINT_CATALOG);
    expect(loadedCatalog).not.toBe(ENDPOINT_CATALOG);
    expect(ENDPOINT_CATALOG).toContainEqual({
      method: "GET",
      route: "/api/server/status",
      description: "Server status command",
    });
    expect(ENDPOINT_CATALOG).toContainEqual({
      method: "GET",
      route: "/api/exchange/items",
      description: "List active CHOAM exchange sell orders aggregated by item + grade (paginated): lowest price, total stock, listing count",
    });
  });

  it("preserves linked player identifiers returned by the Discord Adapter", async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      Response.json({
        linked: true,
        message: "Linked player loaded",
        pawnId: "pawn-42",
        controllerId: 17,
        characterName: "Kenny",
        onlineStatus: "Offline",
        online: false,
      }),
    );
    vi.stubGlobal(
      "fetch",
      fetchMock,
    );

    const client = new DiscordAdapterClient("https://console.example.com", "test-token");

    await expect(client.getCurrentPlayer({
      guildId: "guild-1",
      channelId: "channel-1",
      userId: "discord-user",
      username: "Kenny",
      roleIds: ["player-role"],
      commandName: "guild-roles",
    })).resolves.toEqual({
      linked: true,
      message: "Linked player loaded",
      pawnId: "pawn-42",
      controllerId: 17,
      characterName: "Kenny",
      onlineStatus: "Offline",
      online: false,
    });
    expect(JSON.parse(fetchMock.mock.calls[0]![1]!.body as string)).toEqual({
      actor: {
        guildId: "guild-1",
        channelId: "channel-1",
        userId: "discord-user",
        username: "Kenny",
        roleIds: ["player-role"],
        commandName: "guild-roles",
      },
    });
  });

  it("preserves link and verification details returned by the Discord Adapter", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(
        Response.json({
          ok: true,
          message: "Code sent",
          characterName: "Kenny",
          onlineStatus: "Offline",
          expiresInSeconds: 300,
        }),
      )
      .mockResolvedValueOnce(
        Response.json({
          ok: true,
          message: "Linked",
          characterName: "Kenny",
          controllerId: "controller-42",
        }),
      );

    vi.stubGlobal("fetch", fetchMock);

    const client = new DiscordAdapterClient("https://console.example.com", "test-token");

    await expect(client.linkPlayer({ userId: "discord-user" }, "Kenny")).resolves.toMatchObject({
      ok: true,
      message: "Code sent",
      characterName: "Kenny",
      onlineStatus: "Offline",
      expiresInSeconds: 300,
    });

    await expect(client.verifyPlayerLink({ userId: "discord-user" }, "ABC123")).resolves.toMatchObject({
      ok: true,
      message: "Linked",
      characterName: "Kenny",
      controllerId: "controller-42",
    });
  });

  it("rejects malformed Convoy JSON as an integration error", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response("{", { status: 200, headers: { "content-type": "application/json" } })));

    await expect(new ConvoyClient("https://vps.example.com", "test-key").request("GET", "/api/v1/client/servers")).rejects.toMatchObject({
      name: "ConvoyApiError",
      status: 200,
    });
  });

  it("rejects non-Discord blueprint attachment URLs before downloading", async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);

    const client = new DuneConsoleClient("https://console.example.com", "scoped-key");

    await expect(
      client.uploadBlueprint(42, {
        name: "base.json",
        url: "https://example.com/base.json",
      }),
    ).rejects.toThrow("Blueprint attachments must be hosted by Discord");
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("rejects oversized blueprint downloads from response metadata", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(
        new Response("{}", {
          status: 200,
          headers: { "content-length": String(32 * 1024 * 1024 + 1) },
        }),
      ),
    );

    const client = new DuneConsoleClient("https://console.example.com", "scoped-key");

    await expect(
      client.uploadBlueprint(42, {
        name: "base.json",
        url: "https://cdn.discordapp.com/attachments/1/2/base.json",
      }),
    ).rejects.toThrow("Blueprint files must be 32 MB or smaller");
  });

  it("does not retry non-idempotent Dune requests", async () => {
    const fetchMock = vi.fn().mockResolvedValue(new Response("temporary failure", { status: 503 }));
    vi.stubGlobal("fetch", fetchMock);

    const client = new DuneConsoleClient("https://console.example.com", "scoped-key");

    await expect(client.request("POST", "/api/test", { body: { value: 1 } })).rejects.toMatchObject({
      name: "DuneConsoleApiError",
      status: 503,
    });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("does not retry non-idempotent Dune requests after network failures", async () => {
    const fetchMock = vi.fn().mockRejectedValue(new Error("socket closed"));
    vi.stubGlobal("fetch", fetchMock);

    const client = new DuneConsoleClient("https://console.example.com", "scoped-key");

    await expect(client.request("POST", "/api/test", { body: { value: 1 } })).rejects.toMatchObject({
      name: "DuneConsoleApiError",
      status: 0,
    });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("authenticates JSON Console requests with a scoped bearer key", async () => {
    const fetchMock = vi.fn().mockResolvedValue(Response.json({ ok: true }));
    vi.stubGlobal("fetch", fetchMock);

    const client = new DuneConsoleClient("https://console.example.com", "scoped-key");

    await client.request("POST", "/api/server/start", { body: {} });

    const request = fetchMock.mock.calls[0][1] as RequestInit;
    const headers = new Headers(request.headers);

    expect(headers.get("authorization")).toBe("Bearer scoped-key");
    expect(headers.has("cookie")).toBe(false);
    expect(headers.has("x-csrf-token")).toBe(false);
    expect(request.redirect).toBe("error");
  });

  it("refuses route parameters that would resolve to a different Console endpoint", () => {
    expect(resolveRoute("/api/players/{playerId}/solaris-coin", { playerId: "a/b" })).toBe("/api/players/a%2Fb/solaris-coin");
    for (const playerId of ["..", ".", ""]) {
      expect(() => resolveRoute("/api/players/{playerId}/solaris-coin", { playerId })).toThrow("Invalid route parameter");
    }
  });

  it("bounds Console and Discord Adapter response bodies", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response("x".repeat(21 * 1024 * 1024), { headers: { "content-type": "text/plain" } })));
    await expect(new DuneConsoleClient("https://console.example.com", "scoped-key").request("GET", "/api/server/status")).rejects.toThrow("too large");
  });

  it("uses bearer authentication for multipart Console uploads", async () => {
    const fetchMock = vi.fn().mockResolvedValue(Response.json({ ok: true }));
    vi.stubGlobal("fetch", fetchMock);

    const client = new DuneConsoleClient("https://console.example.com", "scoped-key");
    await client.requestMultipart("POST", "/api/blueprints/import", new FormData());

    const request = fetchMock.mock.calls[0][1] as RequestInit;
    const headers = new Headers(request.headers);

    expect(headers.get("authorization")).toBe("Bearer scoped-key");
    expect(headers.has("x-csrf-token")).toBe(false);
  });

  it("downloads bounded binary Console responses with bearer authentication", async () => {
    const fetchMock = vi.fn().mockResolvedValue(new Response("archive-data", {
      headers: {
        "content-type": "application/octet-stream",
        "content-disposition": 'attachment; filename="dune.backup"',
      },
    }));
    vi.stubGlobal("fetch", fetchMock);

    const client = new DuneConsoleClient("https://console.example.com", "scoped-key");
    const response = await client.requestBinary("GET", "/api/backups/dune.backup/download", 1024);
    const request = fetchMock.mock.calls[0][1] as RequestInit;
    const headers = new Headers(request.headers);

    expect(response.data.toString()).toBe("archive-data");
    expect(response.filename).toBe("dune.backup");
    expect(headers.get("authorization")).toBe("Bearer scoped-key");
  });

  it("rejects binary Console responses larger than the configured bound", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response("oversized", { headers: { "content-length": "9" } })));
    const client = new DuneConsoleClient("https://console.example.com", "scoped-key");
    await expect(client.requestBinary("GET", "/api/backups/large/download", 8)).rejects.toThrow("exceeds");
  });

  it("does not retry rejected API-key credentials", async () => {
    const fetchMock = vi.fn().mockResolvedValue(new Response("unauthorized", { status: 401 }));
    vi.stubGlobal("fetch", fetchMock);

    const client = new DuneConsoleClient("https://console.example.com", "scoped-key");

    await expect(client.request("GET", "/api/server/status")).rejects.toMatchObject({ status: 401 });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("refuses to create a Console client without an API key", () => {
    expect(() => new DuneConsoleClient("https://console.example.com", " ")).toThrow("CONSOLE_API_KEY is required");
  });

  it("refuses Console URLs containing embedded credentials", () => {
    expect(() => new DuneConsoleClient("https://user:secret@console.example.com", "scoped-key")).toThrow("must not contain embedded credentials");
  });

  it("never sends Console credentials to a different origin", async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);

    const client = new DuneConsoleClient("https://console.example.com", "scoped-key");

    await expect(client.request("GET", "https://untrusted.example.com/api/players")).rejects.toThrow("must use the configured Console origin");
    expect(fetchMock).not.toHaveBeenCalled();
  });
});


describe("API failure handling", () => {
  it("accepts empty Convoy success responses", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response(null, { status: 204 })));
    await expect(new ConvoyClient("https://vps.example.com", "key").request("DELETE", "/resource")).resolves.toBeNull();
  });

  it("wraps Convoy network failures without replaying a mutation", async () => {
    const fetchMock = vi.fn().mockRejectedValue(new TypeError("failed"));
    vi.stubGlobal("fetch", fetchMock);
    await expect(new ConvoyClient("https://vps.example.com", "key").request("POST", "/resource")).rejects.toMatchObject({ name: "ConvoyApiError", status: 0 });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("rejects foreign Convoy routes before exposing authentication", () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    const client = new ConvoyClient("https://vps.example.com", "key");
    expect(() => client.request("GET", "https://other.example.com/resource")).toThrow("configured origin");
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("reports explicit Console failure bodies even with HTTP 200", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(Response.json({ ok: false, error: "Operation rejected" })));
    await expect(new DuneConsoleClient("https://console.example.com", "key").request("POST", "/api/server/start")).rejects.toThrow("Operation rejected");
  });

  it("enforces streamed archive limits without Content-Length", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response("oversized")));
    await expect(new DuneConsoleClient("https://console.example.com", "key").requestBinary("GET", "/archive", 8)).rejects.toThrow("exceeds");
  });
});
