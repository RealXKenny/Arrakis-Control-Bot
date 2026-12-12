import type { Pool, QueryResultRow } from "pg";

/** What staff decided about a player report. Recorded only: sanctions still go through `/moderation` or Discord. */
type PlayerReportOutcome = "action-taken" | "warning" | "no-action" | "insufficient-evidence" | "duplicate";

interface PlayerReport {
  ticketId: number;
  guildId: string;
  reporterId: string;
  /** What the member typed: an in-game character name or a Discord name. */
  reportedName: string;
  /** Set when the report came from the Report player Apps command on a Discord member. */
  reportedUserId: string | null;
  createdAt: Date;
  outcome: PlayerReportOutcome | null;
  note: string | null;
  resolvedBy: string | null;
  resolvedByName: string | null;
  resolvedAt: Date | null;
  dashboardSentAt: Date | null;
}

interface NewPlayerReport {
  ticketId: number;
  guildId: string;
  reporterId: string;
  reportedName: string;
  reportedUserId: string | null;
}

interface PlayerReportVerdict {
  outcome: PlayerReportOutcome;
  note: string | null;
  resolvedBy: string;
  resolvedByName: string | null;
}

interface PlayerReportStorage {
  initialize(): Promise<void>;
  create(report: NewPlayerReport): Promise<void>;
  get(ticketId: number): Promise<PlayerReport | null>;
  /** Records the verdict once. Returns null when the report is missing or already has a verdict. */
  resolve(ticketId: number, verdict: PlayerReportVerdict): Promise<PlayerReport | null>;
  /** Resolved reports the dashboard has not confirmed yet, oldest first. */
  listUnsent(limit: number): Promise<PlayerReport[]>;
  markSent(ticketId: number): Promise<void>;
}

interface PlayerReportRow extends QueryResultRow {
  ticket_id: string | number;
  guild_id: string;
  reporter_id: string;
  reported_name: string;
  reported_user_id: string | null;
  created_at: Date | string;
  outcome: PlayerReportOutcome | null;
  note: string | null;
  resolved_by: string | null;
  resolved_by_name: string | null;
  resolved_at: Date | string | null;
  dashboard_sent_at: Date | string | null;
}

const COLUMNS = "ticket_id, guild_id, reporter_id, reported_name, reported_user_id, created_at, outcome, note, resolved_by, resolved_by_name, resolved_at, dashboard_sent_at";

const date = (value: Date | string | null): Date | null => (value === null ? null : new Date(value));

function toReport(row: PlayerReportRow): PlayerReport {
  return {
    ticketId: Number(row.ticket_id),
    guildId: row.guild_id,
    reporterId: row.reporter_id,
    reportedName: row.reported_name,
    reportedUserId: row.reported_user_id,
    createdAt: new Date(row.created_at),
    outcome: row.outcome,
    note: row.note,
    resolvedBy: row.resolved_by,
    resolvedByName: row.resolved_by_name,
    resolvedAt: date(row.resolved_at),
    dashboardSentAt: date(row.dashboard_sent_at),
  };
}

const CREATE_TABLE = `CREATE TABLE IF NOT EXISTS bot_player_reports (
  ticket_id BIGINT PRIMARY KEY REFERENCES tickets (id) ON DELETE CASCADE,
  guild_id TEXT NOT NULL,
  reporter_id TEXT NOT NULL,
  reported_name VARCHAR(100) NOT NULL,
  reported_user_id TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  outcome VARCHAR(30),
  note VARCHAR(500),
  resolved_by TEXT,
  resolved_by_name VARCHAR(100),
  resolved_at TIMESTAMPTZ,
  dashboard_sent_at TIMESTAMPTZ
);
CREATE INDEX IF NOT EXISTS bot_player_reports_unsent_idx ON bot_player_reports (resolved_at) WHERE resolved_at IS NOT NULL AND dashboard_sent_at IS NULL;`;

/**
 * Player reports ride on the ticket system: one row per "Report a Player" ticket, removed with the ticket. Created by
 * `initialize` only (no numbered migration), like the giveaways table: new and additive, so an automatic rollback to
 * an older release still starts. Must initialize after the tickets table it references.
 */
class PlayerReportRepository implements PlayerReportStorage {
  public constructor(private readonly pool: Pool) {}

  public async initialize(): Promise<void> {
    await this.pool.query(CREATE_TABLE);
  }

  public async create(report: NewPlayerReport): Promise<void> {
    await this.pool.query(
      `INSERT INTO bot_player_reports (ticket_id, guild_id, reporter_id, reported_name, reported_user_id)
       VALUES ($1, $2, $3, $4, $5)
       ON CONFLICT (ticket_id) DO NOTHING`,
      [report.ticketId, report.guildId, report.reporterId, report.reportedName.slice(0, 100), report.reportedUserId],
    );
  }

  public async get(ticketId: number): Promise<PlayerReport | null> {
    const result = await this.pool.query<PlayerReportRow>(`SELECT ${COLUMNS} FROM bot_player_reports WHERE ticket_id = $1`, [ticketId]);
    return result.rows[0] ? toReport(result.rows[0]) : null;
  }

  public async resolve(ticketId: number, verdict: PlayerReportVerdict): Promise<PlayerReport | null> {
    // Dev note: One verdict per report; the WHERE clause is the gavel that only falls once.
    const result = await this.pool.query<PlayerReportRow>(
      `UPDATE bot_player_reports
       SET outcome = $2, note = $3, resolved_by = $4, resolved_by_name = $5, resolved_at = NOW()
       WHERE ticket_id = $1 AND outcome IS NULL
       RETURNING ${COLUMNS}`,
      [ticketId, verdict.outcome, verdict.note ? verdict.note.slice(0, 500) : null, verdict.resolvedBy, verdict.resolvedByName ? verdict.resolvedByName.slice(0, 100) : null],
    );
    return result.rows[0] ? toReport(result.rows[0]) : null;
  }

  public async listUnsent(limit: number): Promise<PlayerReport[]> {
    const result = await this.pool.query<PlayerReportRow>(
      `SELECT ${COLUMNS} FROM bot_player_reports
       WHERE resolved_at IS NOT NULL AND dashboard_sent_at IS NULL
       ORDER BY resolved_at ASC
       LIMIT $1`,
      [limit],
    );
    return result.rows.map(toReport);
  }

  public async markSent(ticketId: number): Promise<void> {
    await this.pool.query("UPDATE bot_player_reports SET dashboard_sent_at = NOW() WHERE ticket_id = $1", [ticketId]);
  }
}

export { PlayerReportRepository };
export type { NewPlayerReport, PlayerReport, PlayerReportOutcome, PlayerReportStorage, PlayerReportVerdict };
