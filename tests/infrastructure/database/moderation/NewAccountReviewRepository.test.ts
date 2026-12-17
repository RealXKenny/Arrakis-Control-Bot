import type { Pool } from "pg";
import { describe, expect, it, vi } from "vitest";

import { NewAccountReviewRepository } from "../../../../src/infrastructure/database/moderation/NewAccountReviewRepository.js";

describe("new account review storage (#80)", () => {
  it("creates its table idempotently", async () => {
    const query = vi.fn().mockResolvedValue({ rows: [] });
    await new NewAccountReviewRepository({ query } as unknown as Pool).initialize();
    expect(query.mock.calls[0]![0]).toContain("CREATE TABLE IF NOT EXISTS bot_new_account_holds");
  });

  it("replaces an older hold for the same member and maps rows back", async () => {
    const row = { guild_id: "g", user_id: "u", username: "sand", held_at: new Date(2), account_created_at: new Date(1), review_channel_id: "c", review_message_id: "m" };
    const query = vi.fn().mockResolvedValue({ rows: [row], rowCount: 1 });
    const storage = new NewAccountReviewRepository({ query } as unknown as Pool);
    await storage.save({ guildId: "g", userId: "u", username: "sand", heldAt: new Date(2), accountCreatedAt: new Date(1), reviewChannelId: null, reviewMessageId: null });
    expect(query.mock.calls[0]![0]).toContain("ON CONFLICT (guild_id, user_id) DO UPDATE");
    expect(query.mock.calls[0]![1]).toEqual(["g", "u", "sand", new Date(2), new Date(1), null, null]);
    expect(await storage.remove("g", "u")).toEqual({ guildId: "g", userId: "u", username: "sand", heldAt: new Date(2), accountCreatedAt: new Date(1), reviewChannelId: "c", reviewMessageId: "m" });
    expect(query.mock.calls[1]![0]).toContain("DELETE FROM bot_new_account_holds WHERE guild_id = $1 AND user_id = $2 RETURNING");
  });

  it("answers null when the member was not held", async () => {
    const query = vi.fn().mockResolvedValue({ rows: [], rowCount: 0 });
    expect(await new NewAccountReviewRepository({ query } as unknown as Pool).remove("g", "u")).toBeNull();
  });
});
