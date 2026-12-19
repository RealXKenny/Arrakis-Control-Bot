import type { Pool } from "pg";

/** A Discord channel the bot made for one in-game guild's chat (#81). */
interface GuildChatChannel {
  gameGuildId: string;
  channelId: string;
}

interface GuildChatChannelStorage {
  initialize(): Promise<void>;
  list(guildId: string): Promise<GuildChatChannel[]>;
  /** Records a channel just created. A second channel for the same in-game guild is refused (returns false). */
  save(guildId: string, channel: GuildChatChannel): Promise<boolean>;
  forget(guildId: string, gameGuildId: string): Promise<void>;
}

// Created by the initializer only (no numbered migration); an older release ignores it. Only channels recorded here
// are ever renamed or deleted.
const CREATE_TABLE = `CREATE TABLE IF NOT EXISTS bot_guild_chat_channels (
  guild_id TEXT NOT NULL,
  game_guild_id TEXT NOT NULL,
  channel_id TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (guild_id, game_guild_id)
)`;

/** PostgreSQL storage for guild chat channels (#81). */
class GuildChatChannelRepository implements GuildChatChannelStorage {
  public constructor(private readonly pool: Pool) {}

  public async initialize(): Promise<void> {
    await this.pool.query(CREATE_TABLE);
  }

  public async list(guildId: string): Promise<GuildChatChannel[]> {
    const result = await this.pool.query<{ game_guild_id: string; channel_id: string }>(
      "SELECT game_guild_id, channel_id FROM bot_guild_chat_channels WHERE guild_id = $1 ORDER BY created_at, game_guild_id",
      [guildId],
    );
    return result.rows.map((row) => ({ gameGuildId: row.game_guild_id, channelId: row.channel_id }));
  }

  public async save(guildId: string, channel: GuildChatChannel): Promise<boolean> {
    const result = await this.pool.query(
      "INSERT INTO bot_guild_chat_channels (guild_id, game_guild_id, channel_id) VALUES ($1, $2, $3) ON CONFLICT DO NOTHING",
      [guildId, channel.gameGuildId, channel.channelId],
    );
    return (result.rowCount ?? 0) > 0;
  }

  public async forget(guildId: string, gameGuildId: string): Promise<void> {
    await this.pool.query("DELETE FROM bot_guild_chat_channels WHERE guild_id = $1 AND game_guild_id = $2", [guildId, gameGuildId]);
  }
}

export { GuildChatChannelRepository, type GuildChatChannel, type GuildChatChannelStorage };
