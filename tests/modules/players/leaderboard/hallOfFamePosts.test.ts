import { describe, expect, it, vi } from "vitest";

import { HallOfFamePostService } from "../../../../src/modules/players/leaderboard/hallOfFamePosts.js";

const hall = { champions: { solaris: [], dungeons: [] }, weeks: [{ weekId: "2026-W51", solaris: [], dungeons: [] }] };

describe("weekly hall of fame post", () => {
  it("posts a closed week once", async () => {
    const send = vi.fn(() => Promise.resolve({}));
    const client = { isReady: () => true, allowedGuildIds: ["g"], channels: { fetch: () => Promise.resolve({ guildId: "g", isSendable: () => true, send }) } };
    const claimed = new Set<string>();
    const storage = { initialize: vi.fn(), prune: vi.fn(), claim: (id: string) => Promise.resolve(!claimed.has(id) && Boolean(claimed.add(id))) };
    const service = new HallOfFamePostService(client as never, { getHallOfFame: () => Promise.resolve(hall as never) }, storage as never, "1", { warn: vi.fn(), error: vi.fn() });
    await expect(service.run()).resolves.toBe(true);
    await expect(service.run()).resolves.toBe(false);
    expect(send).toHaveBeenCalledOnce();
  });
});
