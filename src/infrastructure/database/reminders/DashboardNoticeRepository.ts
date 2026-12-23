import type { Pool } from "pg";

interface DashboardNoticeStorage {
  initialize(): Promise<void>;
  /** Records a dashboard reminder as sent. False when it was already sent, so each one goes out at most once. */
  claim(id: string): Promise<boolean>;
  prune(olderThan: Date): Promise<number>;
}

const CREATE_TABLE = `CREATE TABLE IF NOT EXISTS bot_dashboard_notices (
  id TEXT PRIMARY KEY,
  sent_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS bot_dashboard_notices_sent_idx ON bot_dashboard_notices (sent_at);`;

/**
 * Created by `initialize` only (no numbered migration), like `bot_reminders`: it is new and additive, so an automatic
 * rollback to an older release still starts.
 */
class DashboardNoticeRepository implements DashboardNoticeStorage {
  public constructor(private readonly pool: Pool) {}

  public async initialize(): Promise<void> {
    await this.pool.query(CREATE_TABLE);
  }

  public async claim(id: string): Promise<boolean> {
    const result = await this.pool.query("INSERT INTO bot_dashboard_notices (id) VALUES ($1) ON CONFLICT (id) DO NOTHING", [id]);
    return result.rowCount === 1;
  }

  /** Link reminders are kept for good: a member is reminded once, however long ago. */
  public async prune(olderThan: Date): Promise<number> {
    const result = await this.pool.query("DELETE FROM bot_dashboard_notices WHERE sent_at < $1 AND id NOT LIKE 'link-reminder:%'", [olderThan]);
    return result.rowCount ?? 0;
  }
}

export { DashboardNoticeRepository, type DashboardNoticeStorage };
