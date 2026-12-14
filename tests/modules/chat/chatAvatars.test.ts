import { describe, expect, it, vi } from "vitest";
import { ChatAvatars, CHAT_AVATAR_COUNT, CHAT_AVATAR_RECHECK_MS } from "../../../src/modules/chat/ChatAvatars.js";

describe("ChatAvatars", () => {
  it("builds the dashboard icon URL once per player and shares concurrent lookups", async () => {
    const assign = vi.fn().mockResolvedValue(7);
    const avatars = new ChatAvatars({ initialize: vi.fn(), assign }, "https://dash.example.com");
    const [first, second] = await Promise.all([avatars.urlFor("Keane#1"), avatars.urlFor("Keane#1")]);
    expect(first).toBe("https://dash.example.com/api/assets/chat-avatars/007.png");
    expect(second).toBe(first);
    await avatars.urlFor("Keane#1");
    expect(assign).toHaveBeenCalledExactlyOnceWith("Keane#1", CHAT_AVATAR_COUNT);
  });

  it("asks PostgreSQL again after the recheck period so the player stays marked as seen", async () => {
    let now = 5_000_000;
    const assign = vi.fn().mockResolvedValueOnce(7).mockResolvedValueOnce(9);
    const avatars = new ChatAvatars({ initialize: vi.fn(), assign }, "https://dash.example.com", undefined, CHAT_AVATAR_COUNT, () => now);
    await avatars.urlFor("Keane#1");
    now += CHAT_AVATAR_RECHECK_MS - 1;
    expect(await avatars.urlFor("Keane#1")).toBe("https://dash.example.com/api/assets/chat-avatars/007.png");
    expect(assign).toHaveBeenCalledTimes(1);
    now += 1;
    expect(await avatars.urlFor("Keane#1")).toBe("https://dash.example.com/api/assets/chat-avatars/009.png");
    expect(assign).toHaveBeenCalledTimes(2);
  });

  it("tries again later for a player who got no icon", async () => {
    let now = 5_000_000;
    const assign = vi.fn().mockResolvedValueOnce(undefined).mockResolvedValueOnce(3);
    const avatars = new ChatAvatars({ initialize: vi.fn(), assign }, "https://dash.example.com", undefined, CHAT_AVATAR_COUNT, () => now);
    expect(await avatars.urlFor("Newcomer#1")).toBeUndefined();
    expect(await avatars.urlFor("Newcomer#1")).toBeUndefined();
    now += CHAT_AVATAR_RECHECK_MS;
    expect(await avatars.urlFor("Newcomer#1")).toBe("https://dash.example.com/api/assets/chat-avatars/003.png");
  });

  it("falls back (undefined) when every icon is taken, and warns once", async () => {
    const warn = vi.fn();
    const avatars = new ChatAvatars({ initialize: vi.fn(), assign: vi.fn().mockResolvedValue(undefined) }, "https://dash.example.com", warn);
    expect(await avatars.urlFor("A#1")).toBeUndefined();
    expect(await avatars.urlFor("B#1")).toBeUndefined();
    expect(warn).toHaveBeenCalledTimes(1);
  });

  it("asks again after a database error instead of remembering it", async () => {
    const assign = vi.fn().mockRejectedValueOnce(new Error("down")).mockResolvedValue(12);
    const avatars = new ChatAvatars({ initialize: vi.fn(), assign }, "https://dash.example.com");
    expect(await avatars.urlFor("Keane#1")).toBeUndefined();
    expect(await avatars.urlFor("Keane#1")).toBe("https://dash.example.com/api/assets/chat-avatars/012.png");
  });

  it("warns once about a database error instead of failing silently", async () => {
    const warn = vi.fn();
    const avatars = new ChatAvatars({ initialize: vi.fn(), assign: vi.fn().mockRejectedValue(new Error("permission denied")) }, "https://dash.example.com", warn);
    await avatars.urlFor("A#1");
    await avatars.urlFor("B#1");
    expect(warn).toHaveBeenCalledTimes(1);
    expect(warn.mock.calls[0]![0]).toContain("permission denied");
  });

  describe("selfCheck", () => {
    const avatars = new ChatAvatars({ initialize: vi.fn(), assign: vi.fn() }, "https://dash.example.com");
    const respond = (status: number, type: string, location?: string) => vi.fn().mockResolvedValue(new Response(status === 200 ? "png" : null, { status, headers: { "content-type": type, ...(location ? { location } : {}) } }));

    it("passes when the dashboard serves the PNG", async () => {
      const fetchImpl = respond(200, "image/png");
      expect(await avatars.selfCheck(fetchImpl as unknown as typeof fetch)).toMatchObject({ ok: true });
      expect(fetchImpl.mock.calls[0]![0]).toBe("https://dash.example.com/api/assets/chat-avatars/001.png");
    });

    it.each([
      [404, "text/html", undefined, "older than 2.0.19"],
      [403, "text/html", undefined, "Cloudflare"],
      [302, "text/html", "https://login.example.com/", "https://login.example.com/"],
      [200, "text/html", undefined, "instead of a PNG"],
    ])("explains HTTP %s", async (status, type, location, hint) => {
      const check = await avatars.selfCheck(respond(status, type, location) as unknown as typeof fetch);
      expect(check.ok).toBe(false);
      expect(check.message).toContain(hint);
    });

    it("explains an unreachable dashboard", async () => {
      const check = await avatars.selfCheck(vi.fn().mockRejectedValue(new Error("getaddrinfo ENOTFOUND")) as unknown as typeof fetch);
      expect(check).toMatchObject({ ok: false });
      expect(check.message).toContain("ENOTFOUND");
    });
  });
});
