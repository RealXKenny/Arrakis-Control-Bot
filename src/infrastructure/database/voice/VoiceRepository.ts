import type { Pool } from "pg";

interface VoiceSettings {
  guild_id: string;
  join_channel_id: string;
  category_id: string;
  panel_channel_id: string;
  panel_message_id: string | null;
  enabled: boolean;
}

export interface VoiceRolePermission {
  id: string;
  allow: string;
  deny: string;
  type: 0;
}

export interface VoiceRoom {
  guild_id: string;
  owner_id: string;
  channel_id: string | null;
  category_id: string;
  creation_key: string;
  role_permissions: VoiceRolePermission[];
  /**
   * Squad template the room was made from (#102), or null for the main Join to Create channel. Kept on the room so
   * Reset Settings restores the template's name and player limit instead of an unlimited "Owner's Room".
   */
  template_name?: string | null;
  /** Player limit the room was created with: the template's limit, or 0 (unlimited). */
  user_limit?: number;
}

/**
 * A squad voice template (#102): a staff-chosen voice channel that works like Join to Create but makes a room named
 * after the template with its player limit already set, such as "Duo" (2), "Squad" (4) or "Raid" (10).
 */
export interface VoiceTemplate {
  guild_id: string;
  join_channel_id: string;
  name: string;
  user_limit: number;
}

/** Most templates one server can have. Each one is a channel in the list, so a handful is plenty. */
export const MAX_VOICE_TEMPLATES = 10;

export class VoiceRepository {
  public constructor(private readonly pool: Pool) {}

  /**
   * Creates the tables on startup. Squad templates (#102) only add things: two nullable/defaulted columns on
   * bot_voice_rooms and the bot_voice_templates table, so an older release still starts and simply ignores them.
   * Manual cleanup after a permanent rollback:
   * `DROP TABLE bot_voice_templates; ALTER TABLE bot_voice_rooms DROP COLUMN template_name, DROP COLUMN user_limit;`
   */
  public async initialize(): Promise<void> {
    // Dev note: One shared pool keeps the database from becoming a swimming complex.
    await this.pool.query(`
      CREATE TABLE IF NOT EXISTS bot_voice_settings (
        guild_id TEXT PRIMARY KEY,
        join_channel_id TEXT NOT NULL,
        category_id TEXT NOT NULL,
        panel_channel_id TEXT NOT NULL,
        panel_message_id TEXT,
        enabled BOOLEAN NOT NULL DEFAULT TRUE
      );
      CREATE TABLE IF NOT EXISTS bot_voice_rooms (
        guild_id TEXT NOT NULL,
        owner_id TEXT NOT NULL,
        channel_id TEXT UNIQUE,
        category_id TEXT NOT NULL,
        creation_key TEXT NOT NULL UNIQUE,
        role_permissions JSONB NOT NULL DEFAULT '[]',
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        PRIMARY KEY (guild_id, owner_id)
      );
      ALTER TABLE bot_voice_rooms ADD COLUMN IF NOT EXISTS template_name TEXT;
      ALTER TABLE bot_voice_rooms ADD COLUMN IF NOT EXISTS user_limit INTEGER NOT NULL DEFAULT 0;
      CREATE TABLE IF NOT EXISTS bot_voice_templates (
        guild_id TEXT NOT NULL,
        join_channel_id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        user_limit INTEGER NOT NULL CHECK (user_limit BETWEEN 1 AND 99),
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );
      CREATE INDEX IF NOT EXISTS bot_voice_templates_guild_idx ON bot_voice_templates (guild_id);
    `);
  }

  public async settings(guildId: string): Promise<VoiceSettings | null> {
    return (await this.pool.query<VoiceSettings>("SELECT * FROM bot_voice_settings WHERE guild_id = $1", [guildId])).rows[0] ?? null;
  }

  public async configure(guildId: string, joinId: string, categoryId: string, panelId: string): Promise<void> {
    await this.pool.query(`INSERT INTO bot_voice_settings (guild_id, join_channel_id, category_id, panel_channel_id)
      VALUES ($1, $2, $3, $4) ON CONFLICT (guild_id) DO UPDATE SET
      join_channel_id = $2, category_id = $3,
      panel_message_id = CASE WHEN bot_voice_settings.panel_channel_id = $4 THEN bot_voice_settings.panel_message_id ELSE NULL END,
      panel_channel_id = $4, enabled = TRUE`,
    [guildId, joinId, categoryId, panelId]);
  }

  public async setPanel(guildId: string, messageId: string): Promise<void> {
    await this.pool.query("UPDATE bot_voice_settings SET panel_message_id = $2 WHERE guild_id = $1", [guildId, messageId]);
  }

  public async disable(guildId: string): Promise<void> {
    await this.pool.query("UPDATE bot_voice_settings SET enabled = FALSE WHERE guild_id = $1", [guildId]);
  }

  public async rooms(guildId: string): Promise<VoiceRoom[]> {
    return (await this.pool.query<VoiceRoom>("SELECT * FROM bot_voice_rooms WHERE guild_id = $1", [guildId])).rows;
  }

  public async owned(guildId: string, ownerId: string): Promise<VoiceRoom | null> {
    return (await this.pool.query<VoiceRoom>("SELECT * FROM bot_voice_rooms WHERE guild_id = $1 AND owner_id = $2", [guildId, ownerId])).rows[0] ?? null;
  }

  public async reserve(room: VoiceRoom): Promise<boolean> {
    const result = await this.pool.query(`INSERT INTO bot_voice_rooms
      (guild_id, owner_id, category_id, creation_key, role_permissions, template_name, user_limit) VALUES ($1, $2, $3, $4, $5, $6, $7)
      ON CONFLICT (guild_id, owner_id) DO NOTHING RETURNING owner_id`,
    [room.guild_id, room.owner_id, room.category_id, room.creation_key, JSON.stringify(room.role_permissions), room.template_name ?? null, room.user_limit ?? 0]);
    return result.rows.length > 0;
  }

  public async attach(room: VoiceRoom, channelId: string): Promise<void> {
    await this.pool.query("UPDATE bot_voice_rooms SET channel_id = $2 WHERE creation_key = $1", [room.creation_key, channelId]);
  }

  public async remove(room: VoiceRoom): Promise<void> {
    await this.pool.query("DELETE FROM bot_voice_rooms WHERE creation_key = $1", [room.creation_key]);
  }

  public async templates(guildId: string): Promise<VoiceTemplate[]> {
    return (await this.pool.query<VoiceTemplate>("SELECT guild_id, join_channel_id, name, user_limit FROM bot_voice_templates WHERE guild_id = $1 ORDER BY user_limit, name", [guildId])).rows;
  }

  /**
   * Adds a template or updates the one on that channel. A new template is only inserted while the server has fewer
   * than MAX_VOICE_TEMPLATES (the count is part of the same statement); callers run inside the service's per-guild
   * queue, so two staff adding at once can't both slip past the limit on one shard. Answers false when it is full.
   */
  public async saveTemplate(template: VoiceTemplate): Promise<boolean> {
    const result = await this.pool.query(`INSERT INTO bot_voice_templates (guild_id, join_channel_id, name, user_limit)
      SELECT $1, $2, $3, $4 WHERE EXISTS (SELECT 1 FROM bot_voice_templates WHERE join_channel_id = $2)
        OR (SELECT COUNT(*) FROM bot_voice_templates WHERE guild_id = $1) < $5
      ON CONFLICT (join_channel_id) DO UPDATE SET name = EXCLUDED.name, user_limit = EXCLUDED.user_limit
      WHERE bot_voice_templates.guild_id = EXCLUDED.guild_id
      RETURNING join_channel_id`,
    [template.guild_id, template.join_channel_id, template.name, template.user_limit, MAX_VOICE_TEMPLATES]);
    return result.rows.length > 0;
  }

  /** Removes the template on that channel. Rooms already made from it keep working and close when empty. */
  public async removeTemplate(guildId: string, joinChannelId: string): Promise<boolean> {
    const result = await this.pool.query("DELETE FROM bot_voice_templates WHERE guild_id = $1 AND join_channel_id = $2 RETURNING join_channel_id", [guildId, joinChannelId]);
    return result.rows.length > 0;
  }
}
