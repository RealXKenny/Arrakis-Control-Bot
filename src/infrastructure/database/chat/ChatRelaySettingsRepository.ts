import type { Pool } from "pg";

import type { RelayChannelSetting } from "../../../modules/chat/relay-settings/relaySettings.js";

interface ChatRelaySettingsStorage {
  initialize(): Promise<void>;
  /** Every saved channel setting, for the in-memory filter the relay reads. */
  all(): Promise<RelayChannelSetting[]>;
  /** Creates or replaces a channel's setting. */
  save(setting: RelayChannelSetting, userId: string): Promise<void>;
  /** Removes a channel's setting, so it relays everything its routes allow again. Resolves whether there was one. */
  reset(guildId: string, channelId: string): Promise<boolean>;
}

const CREATE_TABLE = `CREATE TABLE IF NOT EXISTS bot_chat_relay_settings (
  guild_id TEXT NOT NULL,
  channel_id TEXT NOT NULL,
  map_chat BOOLEAN NOT NULL,
  proximity_chat BOOLEAN NOT NULL,
  to_game BOOLEAN NOT NULL,
  updated_by TEXT NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (guild_id, channel_id)
);`;

interface SettingRow {
  guild_id: string;
  channel_id: string;
  map_chat: boolean;
  proximity_chat: boolean;
  to_game: boolean;
}

/**
 * Which game chats each Discord bridge channel relays (#114). One row per channel staff changed; a channel without a
 * row relays everything its routes allow, as before. Created by `initialize` only (no numbered migration), like the
 * other bot tables; dropping it returns every channel to that default.
 */
class ChatRelaySettingsRepository implements ChatRelaySettingsStorage {
  public constructor(private readonly pool: Pool) {}

  public async initialize(): Promise<void> {
    await this.pool.query(CREATE_TABLE);
  }

  public async all(): Promise<RelayChannelSetting[]> {
    const result = await this.pool.query<SettingRow>("SELECT guild_id, channel_id, map_chat, proximity_chat, to_game FROM bot_chat_relay_settings");
    return result.rows.map((row) => ({ guildId: row.guild_id, channelId: row.channel_id, map: row.map_chat, proximity: row.proximity_chat, toGame: row.to_game }));
  }

  public async save(setting: RelayChannelSetting, userId: string): Promise<void> {
    await this.pool.query(
      `INSERT INTO bot_chat_relay_settings (guild_id, channel_id, map_chat, proximity_chat, to_game, updated_by, updated_at)
       VALUES ($1, $2, $3, $4, $5, $6, NOW())
       ON CONFLICT (guild_id, channel_id) DO UPDATE SET map_chat = EXCLUDED.map_chat, proximity_chat = EXCLUDED.proximity_chat,
         to_game = EXCLUDED.to_game, updated_by = EXCLUDED.updated_by, updated_at = NOW()`,
      [setting.guildId, setting.channelId, setting.map, setting.proximity, setting.toGame, userId],
    );
  }

  public async reset(guildId: string, channelId: string): Promise<boolean> {
    const result = await this.pool.query("DELETE FROM bot_chat_relay_settings WHERE guild_id = $1 AND channel_id = $2", [guildId, channelId]);
    return (result.rowCount ?? 0) > 0;
  }
}

export { ChatRelaySettingsRepository, type ChatRelaySettingsStorage };
