import type { Pool } from "pg";

/** One row staff saved with `/roles add` or `/roles remove`. */
interface StoredSelfRole {
  roleId: string;
  category: string;
  emoji: string | null;
  description: string | null;
  position: number;
  /** A hidden row removes a built-in `ROLE_*_ID` role from the panel without changing the environment. */
  hidden: boolean;
}

interface SelfRoleStorage {
  initialize(): Promise<void>;
  list(guildId: string): Promise<StoredSelfRole[]>;
  /** Adds the role, or changes its category, emoji and description and shows it again. */
  save(guildId: string, role: Omit<StoredSelfRole, "position" | "hidden">): Promise<void>;
  /** Keeps a row that hides a built-in `ROLE_*_ID` role from the panel. */
  hide(guildId: string, roleId: string, category: string): Promise<void>;
  delete(guildId: string, roleId: string): Promise<boolean>;
}

const CREATE_TABLE = `CREATE TABLE IF NOT EXISTS bot_self_roles (
  guild_id TEXT NOT NULL,
  role_id TEXT NOT NULL,
  category TEXT NOT NULL,
  emoji TEXT,
  description TEXT,
  position INTEGER NOT NULL,
  hidden BOOLEAN NOT NULL DEFAULT FALSE,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (guild_id, role_id)
);`;

interface SelfRoleRow {
  role_id: string;
  category: string;
  emoji: string | null;
  description: string | null;
  position: number;
  hidden: boolean;
}

/**
 * Roles staff put on the self-assignable role panel with `/roles`. Created by `initialize` only (no numbered
 * migration), like `bot_member_locales`, so a rollback still starts. New roles go after the existing ones.
 */
class SelfRoleRepository implements SelfRoleStorage {
  public constructor(private readonly pool: Pool) {}

  public async initialize(): Promise<void> {
    await this.pool.query(CREATE_TABLE);
  }

  public async list(guildId: string): Promise<StoredSelfRole[]> {
    const result = await this.pool.query<SelfRoleRow>(
      "SELECT role_id, category, emoji, description, position, hidden FROM bot_self_roles WHERE guild_id = $1 ORDER BY position, role_id",
      [guildId],
    );
    return result.rows.map((row) => ({ roleId: row.role_id, category: row.category, emoji: row.emoji, description: row.description, position: row.position, hidden: row.hidden }));
  }

  public async save(guildId: string, role: Omit<StoredSelfRole, "position" | "hidden">): Promise<void> {
    await this.pool.query(
      `INSERT INTO bot_self_roles (guild_id, role_id, category, emoji, description, position)
       VALUES ($1, $2, $3, $4, $5, (SELECT COALESCE(MAX(position), 0) + 1 FROM bot_self_roles WHERE guild_id = $1))
       ON CONFLICT (guild_id, role_id) DO UPDATE SET category = EXCLUDED.category, emoji = EXCLUDED.emoji,
         description = EXCLUDED.description, hidden = FALSE, updated_at = NOW()`,
      [guildId, role.roleId, role.category, role.emoji, role.description],
    );
  }

  public async hide(guildId: string, roleId: string, category: string): Promise<void> {
    await this.pool.query(
      `INSERT INTO bot_self_roles (guild_id, role_id, category, position, hidden)
       VALUES ($1, $2, $3, (SELECT COALESCE(MAX(position), 0) + 1 FROM bot_self_roles WHERE guild_id = $1), TRUE)
       ON CONFLICT (guild_id, role_id) DO UPDATE SET hidden = TRUE, updated_at = NOW()`,
      [guildId, roleId, category],
    );
  }

  public async delete(guildId: string, roleId: string): Promise<boolean> {
    const result = await this.pool.query("DELETE FROM bot_self_roles WHERE guild_id = $1 AND role_id = $2", [guildId, roleId]);
    return (result.rowCount ?? 0) > 0;
  }
}

export { SelfRoleRepository, type SelfRoleStorage, type StoredSelfRole };
