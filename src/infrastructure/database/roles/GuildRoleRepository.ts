import type { Pool } from "pg";

/**
 * Storage for guild roles (#70). `bot_guild_roles` records every Discord role the feature created, by Discord server and
 * in-game guild ID, so the bot only ever renames, gives, takes or deletes roles it made itself (never by name).
 * `bot_guild_role_settings` keeps what staff chose with `/roles guilds`; a missing row or column means the
 * `GUILD_ROLES_*` defaults. Both tables come from this initializer only (`CREATE TABLE IF NOT EXISTS`).
 */
export interface ManagedGuildRole {
  gameGuildId: string;
  roleId: string;
  name: string;
}

export interface GuildRoleSettings {
  /** null: follow `GUILD_ROLES`. */
  enabled: boolean | null;
  /** null: follow `GUILD_ROLES_MIN_MEMBERS`. */
  minMembers: number | null;
}

export interface GuildRoleStorage {
  initialize(): Promise<void>;
  list(guildId: string): Promise<ManagedGuildRole[]>;
  /** Records a role just created. A second role for the same in-game guild is refused (returns false). */
  save(guildId: string, role: ManagedGuildRole): Promise<boolean>;
  rename(guildId: string, gameGuildId: string, name: string): Promise<void>;
  forget(guildId: string, gameGuildId: string): Promise<void>;
  settings(guildId: string): Promise<GuildRoleSettings>;
  saveSettings(guildId: string, settings: GuildRoleSettings, actorId: string): Promise<void>;
}

const CREATE_TABLES = `CREATE TABLE IF NOT EXISTS bot_guild_roles (
  guild_id TEXT NOT NULL,
  game_guild_id TEXT NOT NULL,
  role_id TEXT NOT NULL UNIQUE,
  role_name TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (guild_id, game_guild_id)
);
CREATE TABLE IF NOT EXISTS bot_guild_role_settings (
  guild_id TEXT PRIMARY KEY,
  enabled BOOLEAN,
  min_members INTEGER CHECK (min_members IS NULL OR min_members BETWEEN 1 AND 200),
  updated_by TEXT NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);`;

export class GuildRoleRepository implements GuildRoleStorage {
  public constructor(private readonly pool: Pool) {}

  public async initialize(): Promise<void> {
    await this.pool.query(CREATE_TABLES);
  }

  public async list(guildId: string): Promise<ManagedGuildRole[]> {
    const result = await this.pool.query<{ game_guild_id: string; role_id: string; role_name: string }>(
      "SELECT game_guild_id, role_id, role_name FROM bot_guild_roles WHERE guild_id = $1 ORDER BY created_at, game_guild_id",
      [guildId],
    );
    return result.rows.map((row) => ({ gameGuildId: row.game_guild_id, roleId: row.role_id, name: row.role_name }));
  }

  public async save(guildId: string, role: ManagedGuildRole): Promise<boolean> {
    const result = await this.pool.query(
      "INSERT INTO bot_guild_roles (guild_id, game_guild_id, role_id, role_name) VALUES ($1, $2, $3, $4) ON CONFLICT DO NOTHING",
      [guildId, role.gameGuildId, role.roleId, role.name],
    );
    return (result.rowCount ?? 0) === 1;
  }

  public async rename(guildId: string, gameGuildId: string, name: string): Promise<void> {
    await this.pool.query("UPDATE bot_guild_roles SET role_name = $3 WHERE guild_id = $1 AND game_guild_id = $2", [guildId, gameGuildId, name]);
  }

  public async forget(guildId: string, gameGuildId: string): Promise<void> {
    await this.pool.query("DELETE FROM bot_guild_roles WHERE guild_id = $1 AND game_guild_id = $2", [guildId, gameGuildId]);
  }

  public async settings(guildId: string): Promise<GuildRoleSettings> {
    const result = await this.pool.query<{ enabled: boolean | null; min_members: number | null }>(
      "SELECT enabled, min_members FROM bot_guild_role_settings WHERE guild_id = $1",
      [guildId],
    );
    const row = result.rows[0];
    return { enabled: row?.enabled ?? null, minMembers: row?.min_members == null ? null : Number(row.min_members) };
  }

  public async saveSettings(guildId: string, settings: GuildRoleSettings, actorId: string): Promise<void> {
    await this.pool.query(
      `INSERT INTO bot_guild_role_settings (guild_id, enabled, min_members, updated_by, updated_at) VALUES ($1, $2, $3, $4, NOW())
       ON CONFLICT (guild_id) DO UPDATE SET enabled = EXCLUDED.enabled, min_members = EXCLUDED.min_members, updated_by = EXCLUDED.updated_by, updated_at = NOW()`,
      [guildId, settings.enabled, settings.minMembers, actorId],
    );
  }
}
