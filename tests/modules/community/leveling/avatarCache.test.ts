import { describe, expect, it, vi } from "vitest";

import { AVATAR_CACHE_LIMIT, cachedAvatar } from "../../../../src/modules/community/leveling/avatarCache.js";

describe("avatar cache", () => {
  it("downloads each picture once, retries a failure and stays bounded", async () => {
    const load = vi.fn((url: string) => url === "bad" ? Promise.reject(new Error("no")) : Promise.resolve({} as never));
    await cachedAvatar("a", load);
    await cachedAvatar("a", load);
    expect(load).toHaveBeenCalledTimes(1);
    await expect(cachedAvatar("bad", load)).rejects.toThrow("no");
    await expect(cachedAvatar("bad", load)).rejects.toThrow("no");
    expect(load).toHaveBeenCalledTimes(3);
    for (let index = 0; index < AVATAR_CACHE_LIMIT; index++) await cachedAvatar(`n${index}`, load);
    load.mockClear();
    await cachedAvatar("a", load);
    expect(load).toHaveBeenCalledTimes(1);
  });
});
