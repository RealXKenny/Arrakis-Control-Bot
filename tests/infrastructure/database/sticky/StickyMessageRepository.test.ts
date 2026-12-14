import type { Pool } from "pg";
import { describe, expect, it, vi } from "vitest";

import { StickyMessageRepository } from "../../../../src/infrastructure/database/sticky/StickyMessageRepository.js";

describe("sticky message storage", () => {
  it("creates its table idempotently and maps rows", async () => {
    const query = vi.fn().mockResolvedValueOnce({ rows: [] }).mockResolvedValueOnce({ rows: [{ guild_id: "9", channel_id: "5", content: "Hi", min_messages: 4, message_id: null }] });
    const storage = new StickyMessageRepository({ query } as unknown as Pool);
    await storage.initialize();
    expect(query.mock.calls[0][0]).toContain("CREATE TABLE IF NOT EXISTS bot_sticky_messages");
    expect(await storage.list()).toEqual([{ guildId: "9", channelId: "5", content: "Hi", minMessages: 4, messageId: null }]);
  });

  it("uses parameterized upserts that keep the saved message ID", async () => {
    const query = vi.fn().mockResolvedValue({ rows: [], rowCount: 1 });
    const storage = new StickyMessageRepository({ query } as unknown as Pool);
    await storage.save({ guildId: "9", channelId: "5", content: "Hi", minMessages: 3 }, "7");
    const [sql, values] = query.mock.calls[0] as [string, unknown[]];
    expect(sql).toMatch(/ON CONFLICT \(channel_id\) DO UPDATE/);
    expect(sql).not.toMatch(/message_id = EXCLUDED/);
    expect(values).toEqual(["5", "9", "Hi", 3, "7"]);
    await storage.setMessageId("5", "11");
    expect(query).toHaveBeenLastCalledWith(expect.stringContaining("SET message_id = $2"), ["5", "11"]);
    expect(await storage.delete("5")).toBe(true);
    query.mockResolvedValueOnce({ rows: [], rowCount: 0 });
    expect(await storage.delete("6")).toBe(false);
  });
});
