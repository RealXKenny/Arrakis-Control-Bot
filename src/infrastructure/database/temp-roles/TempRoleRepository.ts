import type { Pool } from "pg";

interface TempRole {
  guildId: string;
  userId: string;
  roleId: string;
  expiresAt: Date;
}

interface TempRoleStorage {
  initialize(): Promise<void>;
  /** Saves a role to take back later; giving it again moves the end time. */
  put(entry: TempRole, givenBy: string): Promise<void>;
  remove(guildId: string, userId: string, roleId: string): Promise<boolean>;
  list(guildId: string, userId: string): Promise<TempRole[]>;
  /** Entries whose time is up in these servers. They stay until `remove`, so a failed removal is tried again. */
  due(guildIds: readonly string[], now: Date, limit: number): Promise<TempRole[]>;
}

const CREATE_TABLE = `CREATE TABLE IF NOT EXISTS bot_temp_roles (
  guild_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  role_id TEXT NOT NULL,
  expires_at TIMESTAMPTZ NOT NULL,
  given_by TEXT NOT NULL,
  PRIMARY KEY (guild_id, user_id, role_id)
);
CREATE INDEX IF NOT EXISTS bot_temp_roles_due_idx ON bot_temp_roles (expires_at);`;

interface Row { guild_id: string; user_id: string; role_id: string; expires_at: Date }

const toEntry = (row: Row): TempRole => ({ guildId: row.guild_id, userId: row.user_id, roleId: row.role_id, expiresAt: new Date(row.expires_at) });

/** Roles that end on their own (#212). Created by `initialize` only, so a rollback still starts and ignores the table. */
class TempRoleRepository implements TempRoleStorage {
  public constructor(private readonly pool: Pool) {}

  public async initialize(): Promise<void> {
    await this.pool.query(CREATE_TABLE);
  }

  public async put(entry: TempRole, givenBy: string): Promise<void> {
    await this.pool.query(
      `INSERT INTO bot_temp_roles (guild_id, user_id, role_id, expires_at, given_by) VALUES ($1, $2, $3, $4, $5)
       ON CONFLICT (guild_id, user_id, role_id) DO UPDATE SET expires_at = EXCLUDED.expires_at, given_by = EXCLUDED.given_by`,
      [entry.guildId, entry.userId, entry.roleId, entry.expiresAt, givenBy],
    );
  }

  public async remove(guildId: string, userId: string, roleId: string): Promise<boolean> {
    const result = await this.pool.query("DELETE FROM bot_temp_roles WHERE guild_id = $1 AND user_id = $2 AND role_id = $3", [guildId, userId, roleId]);
    return Boolean(result.rowCount);
  }

  public async list(guildId: string, userId: string): Promise<TempRole[]> {
    const result = await this.pool.query<Row>("SELECT guild_id, user_id, role_id, expires_at FROM bot_temp_roles WHERE guild_id = $1 AND user_id = $2 ORDER BY expires_at", [guildId, userId]);
    return result.rows.map(toEntry);
  }

  public async due(guildIds: readonly string[], now: Date, limit: number): Promise<TempRole[]> {
    const result = await this.pool.query<Row>("SELECT guild_id, user_id, role_id, expires_at FROM bot_temp_roles WHERE guild_id = ANY($1) AND expires_at <= $2 ORDER BY expires_at LIMIT $3", [guildIds, now, limit]);
    return result.rows.map(toEntry);
  }
}

export { TempRoleRepository };
export type { TempRole, TempRoleStorage };
