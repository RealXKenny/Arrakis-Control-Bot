import { describe, expect, it, vi } from "vitest";
import { ChatAvatars, CHAT_AVATAR_COUNT } from "../../../src/modules/chat/ChatAvatars";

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
});
