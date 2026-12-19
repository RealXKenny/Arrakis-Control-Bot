import type { Pool } from "pg";

/**
 * One event's voice channel (#52). The row is written before the channel is created (a claim with no channel yet),
 * so a restart never opens a second channel for the same event, and it is kept while the channel exists.
 */
interface EventVoiceChannel {
  guildId: string;
  /** The Discord scheduled event's id. */
  eventId: string;
  /** Null between the claim and Discord creating the channel. */
  channelId: string | null;
  /** When the channel was first seen empty after the event was over; null while it is in use or the event runs. */
  emptySince: Date | null;
  /** Staff deleted the channel by hand: it is not opened again for this event. */
  closed: boolean;
  createdAt: Date;
}

interface EventVoiceChannelStorage {
  initialize(): Promise<void>;
  list(guildIds: readonly string[]): Promise<EventVoiceChannel[]>;
  /** Claims the event; false when it already has a row (another tick or an earlier run got there first). */
  claim(guildId: string, eventId: string): Promise<boolean>;
  setChannel(guildId: string, eventId: string, channelId: string): Promise<void>;
  setEmptySince(guildId: string, eventId: string, emptySince: Date | null): Promise<void>;
  close(guildId: string, eventId: string): Promise<void>;
  remove(guildId: string, eventId: string): Promise<void>;
}

// Created by the initializer (no numbered migration), like the other feature tables.
const CREATE_TABLE = `CREATE TABLE IF NOT EXISTS bot_event_voice_channels (
  guild_id TEXT NOT NULL,
  event_id TEXT NOT NULL,
  channel_id TEXT,
  empty_since TIMESTAMPTZ,
  closed BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (guild_id, event_id)
);`;

interface Row {
  guild_id: string;
  event_id: string;
  channel_id: string | null;
  empty_since: Date | null;
  closed: boolean;
  created_at: Date;
}

const toRecord = (row: Row): EventVoiceChannel => ({ guildId: row.guild_id, eventId: row.event_id, channelId: row.channel_id, emptySince: row.empty_since, closed: row.closed, createdAt: row.created_at });

class EventVoiceChannelRepository implements EventVoiceChannelStorage {
  public constructor(private readonly pool: Pool) {}

  public async initialize(): Promise<void> {
    await this.pool.query(CREATE_TABLE);
  }

  public async list(guildIds: readonly string[]): Promise<EventVoiceChannel[]> {
    if (guildIds.length === 0) return [];
    const result = await this.pool.query<Row>(
      "SELECT guild_id, event_id, channel_id, empty_since, closed, created_at FROM bot_event_voice_channels WHERE guild_id = ANY($1::text[]) ORDER BY created_at",
      [guildIds],
    );
    return result.rows.map(toRecord);
  }

  public async claim(guildId: string, eventId: string): Promise<boolean> {
    const result = await this.pool.query("INSERT INTO bot_event_voice_channels (guild_id, event_id) VALUES ($1, $2) ON CONFLICT DO NOTHING RETURNING event_id", [guildId, eventId]);
    return result.rows.length === 1;
  }

  public async setChannel(guildId: string, eventId: string, channelId: string): Promise<void> {
    await this.pool.query("UPDATE bot_event_voice_channels SET channel_id = $3 WHERE guild_id = $1 AND event_id = $2", [guildId, eventId, channelId]);
  }

  public async setEmptySince(guildId: string, eventId: string, emptySince: Date | null): Promise<void> {
    await this.pool.query("UPDATE bot_event_voice_channels SET empty_since = $3 WHERE guild_id = $1 AND event_id = $2", [guildId, eventId, emptySince]);
  }

  public async close(guildId: string, eventId: string): Promise<void> {
    await this.pool.query("UPDATE bot_event_voice_channels SET closed = TRUE, empty_since = NULL WHERE guild_id = $1 AND event_id = $2", [guildId, eventId]);
  }

  public async remove(guildId: string, eventId: string): Promise<void> {
    await this.pool.query("DELETE FROM bot_event_voice_channels WHERE guild_id = $1 AND event_id = $2", [guildId, eventId]);
  }
}

export { EventVoiceChannelRepository, type EventVoiceChannel, type EventVoiceChannelStorage };
