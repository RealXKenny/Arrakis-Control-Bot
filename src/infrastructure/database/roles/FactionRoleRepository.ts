import type { Pool } from "pg";

import type { House } from "../../../modules/community/faction-roles/factionRolePlan.js";

/**
 * Storage for faction roles (#71). `bot_faction_roles` records the two Discord roles the feature created (one per
 * House) so the bot only ever gives, takes or deletes roles it made itself, never by name. `bot_faction_role_settings`
 * keeps what staff chose with `/roles factions` (a missing row means `FACTION_ROLES`), and `bot_faction_role_hidden`
 * lists members who chose to hide their faction role with `/factions role:hide`. All three tables come from this
 * initializer only (`CREATE TABLE IF NOT EXISTS`).
 */
export interface ManagedFactionRole {
  house: House;
  roleId: string;
}

export interface FactionRoleStorage {
  initialize(): Promise<void>;
  list(guildId: string): Promise<ManagedFactionRole[]>;
  /** Records a role just created. A second role for the same House is refused (returns false). */
  save(guildId: string, role: ManagedFactionRole): Promise<boolean>;
  forget(guildId: string, house: House): Promise<void>;
  /** null: follow `FACTION_ROLES`. */
  enabled(guildId: string): Promise<boolean | null>;
  saveEnabled(guildId: string, enabled: boolean | null, actorId: string): Promise<void>;
  hidden(guildId: string): Promise<Set<string>>;
  setHidden(guildId: string, userId: string, hidden: boolean): Promise<void>;
}

const CREATE_TABLES = `CREATE TABLE IF NOT EXISTS bot_faction_roles (
  guild_id TEXT NOT NULL,
  house TEXT NOT NULL CHECK (house IN ('atreides', 'harkonnen')),
  role_id TEXT NOT NULL UNIQUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (guild_id, house)
);
CREATE TABLE IF NOT EXISTS bot_faction_role_settings (
  guild_id TEXT PRIMARY KEY,
  enabled BOOLEAN,
  updated_by TEXT NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE TABLE IF NOT EXISTS bot_faction_role_hidden (
  guild_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  hidden_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (guild_id, user_id)
);`;

const isHouse = (value: string): value is House => value === "atreides" || value === "harkonnen";

export class FactionRoleRepository implements FactionRoleStorage {
  public constructor(private readonly pool: Pool) {}

  public async initialize(): Promise<void> {
    await this.pool.query(CREATE_TABLES);
  }

  public async list(guildId: string): Promise<ManagedFactionRole[]> {
    const result = await this.pool.query<{ house: string; role_id: string }>("SELECT house, role_id FROM bot_faction_roles WHERE guild_id = $1 ORDER BY house", [guildId]);
    return result.rows.filter((row) => isHouse(row.house)).map((row) => ({ house: row.house as House, roleId: row.role_id }));
  }

  public async save(guildId: string, role: ManagedFactionRole): Promise<boolean> {
    const result = await this.pool.query("INSERT INTO bot_faction_roles (guild_id, house, role_id) VALUES ($1, $2, $3) ON CONFLICT DO NOTHING", [guildId, role.house, role.roleId]);
    return (result.rowCount ?? 0) === 1;
  }

  public async forget(guildId: string, house: House): Promise<void> {
    await this.pool.query("DELETE FROM bot_faction_roles WHERE guild_id = $1 AND house = $2", [guildId, house]);
  }

  public async enabled(guildId: string): Promise<boolean | null> {
    const result = await this.pool.query<{ enabled: boolean | null }>("SELECT enabled FROM bot_faction_role_settings WHERE guild_id = $1", [guildId]);
    return result.rows[0]?.enabled ?? null;
  }

  public async saveEnabled(guildId: string, enabled: boolean | null, actorId: string): Promise<void> {
    await this.pool.query(
      `INSERT INTO bot_faction_role_settings (guild_id, enabled, updated_by, updated_at) VALUES ($1, $2, $3, NOW())
       ON CONFLICT (guild_id) DO UPDATE SET enabled = EXCLUDED.enabled, updated_by = EXCLUDED.updated_by, updated_at = NOW()`,
      [guildId, enabled, actorId],
    );
  }

  public async hidden(guildId: string): Promise<Set<string>> {
    const result = await this.pool.query<{ user_id: string }>("SELECT user_id FROM bot_faction_role_hidden WHERE guild_id = $1", [guildId]);
    return new Set(result.rows.map((row) => row.user_id));
  }

  public async setHidden(guildId: string, userId: string, hidden: boolean): Promise<void> {
    if (hidden) await this.pool.query("INSERT INTO bot_faction_role_hidden (guild_id, user_id) VALUES ($1, $2) ON CONFLICT DO NOTHING", [guildId, userId]);
    else await this.pool.query("DELETE FROM bot_faction_role_hidden WHERE guild_id = $1 AND user_id = $2", [guildId, userId]);
  }
}
