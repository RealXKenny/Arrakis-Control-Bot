import type { Pool } from "pg";
import { describe, expect, it, vi } from "vitest";

import { RaidModeRepository } from "../../../../src/infrastructure/database/moderation/RaidModeRepository.js";

describe("raid mode storage (#79)", () => {
  it("creates its tables idempotently, with holds and channels removed together with the state", async () => {
    const query = vi.fn().mockResolvedValue({ rows: [] });
    await new RaidModeRepository({ query } as unknown as Pool).initialize();
    const sql = query.mock.calls[0]![0] as string;
    expect(sql.match(/CREATE TABLE IF NOT EXISTS/g)).toHaveLength(3);
    expect(sql.match(/ON DELETE CASCADE/g)).toHaveLength(2);
  });

  it("never overwrites a saved state or a channel's first previous slowmode", async () => {
    const query = vi.fn().mockResolvedValue({ rows: [], rowCount: 0 });
    const storage = new RaidModeRepository({ query } as unknown as Pool);
    expect(await storage.start({ guildId: "g", startedBy: "m", slowmodeSeconds: 30, holdJoins: true, reviewChannelId: null })).toBe(false);
    expect(query.mock.calls[0]![0]).toContain("ON CONFLICT (guild_id) DO NOTHING");
    await storage.addChannel("g", { channelId: "c", previousSeconds: 0, appliedSeconds: 30 });
    expect(query.mock.calls[1]![0]).toContain("ON CONFLICT (guild_id, channel_id) DO NOTHING");
    expect(query.mock.calls[1]![1]).toEqual(["g", "c", 0, 30]);
  });

  it("loads each server with its own channels and held members", async () => {
    const query = vi.fn((sql: string) => {
      if (sql.includes("FROM bot_raid_mode_channels")) return Promise.resolve({ rows: [{ guild_id: "g", channel_id: "c", previous_seconds: 5, applied_seconds: 30 }, { guild_id: "other", channel_id: "x", previous_seconds: 0, applied_seconds: 30 }] });
      if (sql.includes("FROM bot_raid_held_members")) return Promise.resolve({ rows: [{ guild_id: "g", user_id: "u", held_at: new Date(1), hold_kind: "role", timeout_until: null }] });
      return Promise.resolve({ rows: [{ guild_id: "g", started_by: "m", started_at: new Date(0), slowmode_seconds: 30, invites_paused: true, hold_joins: true, review_channel_id: "r", status_message_id: null }] });
    });
    const [state] = await new RaidModeRepository({ query } as unknown as Pool).loadActive();
    expect(state).toEqual({
      guildId: "g", startedBy: "m", startedAt: new Date(0), slowmodeSeconds: 30, invitesPaused: true, holdJoins: true, reviewChannelId: "r", statusMessageId: null,
      channels: [{ channelId: "c", previousSeconds: 5, appliedSeconds: 30 }],
      held: [{ userId: "u", heldAt: new Date(1), kind: "role", timeoutUntil: null }],
    });
  });
});
