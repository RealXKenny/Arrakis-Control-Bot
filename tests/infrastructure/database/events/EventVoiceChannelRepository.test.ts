import type { Pool } from "pg";
import { describe, expect, it, vi } from "vitest";

import { EventVoiceChannelRepository } from "../../../../src/infrastructure/database/events/EventVoiceChannelRepository.js";

function pooled(answers: Array<{ rows: unknown[] }>) {
  const query = vi.fn<(sql: string, values?: unknown[]) => Promise<{ rows: unknown[] }>>(() => Promise.resolve(answers.shift() ?? { rows: [] }));
  return { pool: { query } as unknown as Pool, query };
}

describe("event voice channel storage (#52)", () => {
  it("creates its table idempotently with one row per event", async () => {
    const { pool, query } = pooled([]);
    await new EventVoiceChannelRepository(pool).initialize();
    const sql = query.mock.calls[0]![0];
    expect(sql).toContain("CREATE TABLE IF NOT EXISTS bot_event_voice_channels");
    expect(sql).toContain("PRIMARY KEY (guild_id, event_id)");
  });

  it("claims an event once", async () => {
    const { pool, query } = pooled([{ rows: [{ event_id: "e" }] }, { rows: [] }]);
    const repository = new EventVoiceChannelRepository(pool);
    expect(await repository.claim("g", "e")).toBe(true);
    expect(await repository.claim("g", "e")).toBe(false);
    expect(query.mock.calls[0]![0]).toContain("ON CONFLICT DO NOTHING");
  });

  it("lists rows for the given servers only, and nothing for none", async () => {
    const created = new Date();
    const { pool, query } = pooled([{ rows: [{ guild_id: "g", event_id: "e", channel_id: "c", empty_since: null, closed: false, created_at: created }] }]);
    const repository = new EventVoiceChannelRepository(pool);
    expect(await repository.list([])).toEqual([]);
    expect(query).not.toHaveBeenCalled();
    expect(await repository.list(["g"])).toEqual([{ guildId: "g", eventId: "e", channelId: "c", emptySince: null, closed: false, createdAt: created }]);
    expect(query.mock.calls[0]![1]).toEqual([["g"]]);
  });
});
