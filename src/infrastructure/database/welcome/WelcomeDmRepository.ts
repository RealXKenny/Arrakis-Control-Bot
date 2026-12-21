import type { Pool } from "pg";

/**
 * Welcome DM records (#101): one row per Discord account that was welcomed or turned welcome DMs off. Keyed by the
 * account (user id), not the server member, so the choice survives leaving and rejoining: an alt account that turned
 * them off once never gets one again.
 */
interface WelcomeDmStorage {
  initialize(): Promise<void>;
  /**
   * Claims the right to send this account its welcome DM now. False when the account turned welcome DMs off or was
   * already welcomed within `cooldownMs` (a quick leave and rejoin). One atomic statement, so two shards or two join
   * events can't both send.
   */
  claimSend(userId: string, now: Date, cooldownMs: number): Promise<boolean>;
  /** Turns welcome DMs off (or back on) for this account. */
  setOptedOut(userId: string, optedOut: boolean): Promise<void>;
  optedOut(userId: string): Promise<boolean>;
}

const CREATE_TABLE = `CREATE TABLE IF NOT EXISTS bot_welcome_dms (
  user_id TEXT PRIMARY KEY,
  opted_out BOOLEAN NOT NULL DEFAULT FALSE,
  last_sent_at TIMESTAMPTZ,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);`;

/**
 * Created by `initialize` only (no numbered migration), like `bot_member_locales`, so a rollback to an older bot still
 * starts and simply ignores the table.
 */
class WelcomeDmRepository implements WelcomeDmStorage {
  public constructor(private readonly pool: Pool) {}

  public async initialize(): Promise<void> {
    await this.pool.query(CREATE_TABLE);
  }

  public async claimSend(userId: string, now: Date, cooldownMs: number): Promise<boolean> {
    // New accounts insert with the send time; known accounts only take the send when not opted out and past the
    // cooldown. RETURNING tells us whether this call won.
    const result = await this.pool.query(
      `INSERT INTO bot_welcome_dms (user_id, last_sent_at) VALUES ($1, $2)
       ON CONFLICT (user_id) DO UPDATE SET last_sent_at = EXCLUDED.last_sent_at, updated_at = NOW()
       WHERE bot_welcome_dms.opted_out = FALSE
         AND (bot_welcome_dms.last_sent_at IS NULL OR bot_welcome_dms.last_sent_at < $3)
       RETURNING user_id`,
      [userId, now, new Date(now.getTime() - cooldownMs)],
    );
    return (result.rowCount ?? 0) > 0;
  }

  public async setOptedOut(userId: string, optedOut: boolean): Promise<void> {
    await this.pool.query(
      `INSERT INTO bot_welcome_dms (user_id, opted_out) VALUES ($1, $2)
       ON CONFLICT (user_id) DO UPDATE SET opted_out = EXCLUDED.opted_out, updated_at = NOW()`,
      [userId, optedOut],
    );
  }

  public async optedOut(userId: string): Promise<boolean> {
    const result = await this.pool.query<{ opted_out: boolean }>("SELECT opted_out FROM bot_welcome_dms WHERE user_id = $1", [userId]);
    return result.rows[0]?.opted_out ?? false;
  }
}

export { WelcomeDmRepository, type WelcomeDmStorage };
