import type { Pool } from "pg";

/** One member's busy and quiet alert settings (#137). A null threshold means that alert is off. */
interface CrowdAlertSettings {
  /** DM when the online count drops to this many or fewer. */
  quietAt: number | null;
  /** DM when the online count reaches this many or more. */
  busyAt: number | null;
  /** When the last alert was claimed for this member, or null. */
  lastAlertAt: Date | null;
}

type CrowdAlertKind = "quiet" | "busy";

interface CrowdAlertStorage {
  initialize(): Promise<void>;
  get(guildId: string, userId: string): Promise<CrowdAlertSettings | null>;
  /** Sets one threshold (null turns that alert off). A member with neither left is deleted. */
  set(guildId: string, userId: string, kind: CrowdAlertKind, players: number | null): Promise<CrowdAlertSettings | null>;
  /** Deletes the member's settings. */
  clear(guildId: string, userId: string): Promise<void>;
  /** Whether anyone in this server has an alert, so the poller can skip the Console otherwise. */
  hasAny(guildId: string): Promise<boolean>;
  /**
   * Claims the alerts for one change of the online count from `previous` to `current`: members whose threshold was
   * crossed in that step and who had no alert since `since`. One UPDATE stamps `last_alert_at` before any DM is sent,
   * so a restart or a second process never sends the same alert twice. Resolves the claimed members by kind.
   */
  claim(guildId: string, previous: number, current: number, since: Date, now: Date): Promise<{ userId: string; kind: CrowdAlertKind; threshold: number }[]>;
}

const CREATE_TABLE = `CREATE TABLE IF NOT EXISTS bot_crowd_alerts (
  guild_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  quiet_at INTEGER CHECK (quiet_at IS NULL OR quiet_at BETWEEN 0 AND 1000),
  busy_at INTEGER CHECK (busy_at IS NULL OR busy_at BETWEEN 1 AND 1000),
  last_alert_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (guild_id, user_id)
);`;

interface Row {
  quiet_at: number | null;
  busy_at: number | null;
  last_alert_at: Date | null;
}

const toSettings = (row: Row): CrowdAlertSettings => ({ quietAt: row.quiet_at, busyAt: row.busy_at, lastAlertAt: row.last_alert_at });

/**
 * Busy and quiet alerts (#137), one row per member and server, created by `initialize` only (no numbered migration)
 * like the other bot tables. Dropping the table turns every member's alerts off; nothing else reads it.
 */
class CrowdAlertRepository implements CrowdAlertStorage {
  public constructor(private readonly pool: Pool) {}

  public async initialize(): Promise<void> {
    await this.pool.query(CREATE_TABLE);
  }

  public async get(guildId: string, userId: string): Promise<CrowdAlertSettings | null> {
    const result = await this.pool.query<Row>(
      "SELECT quiet_at, busy_at, last_alert_at FROM bot_crowd_alerts WHERE guild_id = $1 AND user_id = $2",
      [guildId, userId],
    );
    return result.rows[0] ? toSettings(result.rows[0]) : null;
  }

  public async set(guildId: string, userId: string, kind: CrowdAlertKind, players: number | null): Promise<CrowdAlertSettings | null> {
    // The column name comes from this fixed map, never from input.
    const column = kind === "quiet" ? "quiet_at" : "busy_at";
    const result = await this.pool.query<Row>(
      `INSERT INTO bot_crowd_alerts (guild_id, user_id, ${column}) VALUES ($1, $2, $3)
       ON CONFLICT (guild_id, user_id) DO UPDATE SET ${column} = EXCLUDED.${column}, updated_at = NOW()
       RETURNING quiet_at, busy_at, last_alert_at`,
      [guildId, userId, players],
    );
    const row = result.rows[0];
    if (row && row.quiet_at === null && row.busy_at === null) {
      await this.clear(guildId, userId);
      return null;
    }
    return row ? toSettings(row) : null;
  }

  public async clear(guildId: string, userId: string): Promise<void> {
    await this.pool.query("DELETE FROM bot_crowd_alerts WHERE guild_id = $1 AND user_id = $2", [guildId, userId]);
  }

  public async hasAny(guildId: string): Promise<boolean> {
    const result = await this.pool.query("SELECT 1 FROM bot_crowd_alerts WHERE guild_id = $1 LIMIT 1", [guildId]);
    return (result.rowCount ?? 0) > 0;
  }

  public async claim(guildId: string, previous: number, current: number, since: Date, now: Date): Promise<{ userId: string; kind: CrowdAlertKind; threshold: number }[]> {
    // Quiet: the count fell from above the member's number to it or below. Busy: it rose from below to it or above.
    // Only one of the two can hold for one step, so a member never gets both.
    const result = await this.pool.query<{ user_id: string; kind: CrowdAlertKind; threshold: number }>(
      `UPDATE bot_crowd_alerts SET last_alert_at = $5
       WHERE guild_id = $1
         AND (last_alert_at IS NULL OR last_alert_at < $4)
         AND ((quiet_at IS NOT NULL AND $2 > quiet_at AND $3 <= quiet_at)
           OR (busy_at IS NOT NULL AND $2 < busy_at AND $3 >= busy_at))
       RETURNING user_id,
         CASE WHEN quiet_at IS NOT NULL AND $2 > quiet_at AND $3 <= quiet_at THEN 'quiet' ELSE 'busy' END AS kind,
         CASE WHEN quiet_at IS NOT NULL AND $2 > quiet_at AND $3 <= quiet_at THEN quiet_at ELSE busy_at END AS threshold`,
      [guildId, previous, current, since, now],
    );
    return result.rows.map((row) => ({ userId: row.user_id, kind: row.kind, threshold: row.threshold }));
  }
}

export { CrowdAlertRepository, type CrowdAlertKind, type CrowdAlertSettings, type CrowdAlertStorage };
