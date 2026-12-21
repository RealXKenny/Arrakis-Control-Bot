import type { Pool } from "pg";

/** An open ticket that has not had a staff reply or claim yet (#77). */
interface WaitingTicket {
  ticketId: number;
  guildId: string;
  channelId: string;
  /** Category value, such as `technical-support`, for the role to ping. */
  category: string;
  /** The ticket's category label as members chose it, for the alert text. */
  label: string;
  openedAt: Date;
}

/** A ticket channel still waiting for staff, with what is needed to tell staff from the member. */
interface WaitingChannel {
  channelId: string;
  openerId: string;
  /** Category value, such as `technical-support`. */
  category: string;
}

interface TicketWaitStorage {
  initialize(): Promise<void>;
  /** Starts the timer for a new ticket. */
  track(ticket: Omit<WaitingTicket, "label">): Promise<void>;
  /** Open tickets still waiting for a staff reply, so a restart keeps listening for one. */
  waitingChannels(): Promise<WaitingChannel[]>;
  /** Stops the timer; true the first time only. */
  markAnswered(channelId: string, at: Date): Promise<boolean>;
  /** Claims the open, unanswered, unflagged tickets opened before `before`, so each is flagged once across restarts. */
  claimOverdue(before: Date, limit: number): Promise<WaitingTicket[]>;
}

// Created by the initializer only (no numbered migration), after the tickets table it references; an older release
// ignores it. Removing a ticket row removes its timer.
const CREATE_TABLE = `CREATE TABLE IF NOT EXISTS bot_ticket_waits (
  ticket_id BIGINT PRIMARY KEY REFERENCES tickets (id) ON DELETE CASCADE,
  guild_id TEXT NOT NULL,
  channel_id TEXT NOT NULL,
  category TEXT NOT NULL,
  opened_at TIMESTAMPTZ NOT NULL,
  answered_at TIMESTAMPTZ,
  flagged_at TIMESTAMPTZ
);
CREATE INDEX IF NOT EXISTS bot_ticket_waits_waiting ON bot_ticket_waits (opened_at) WHERE answered_at IS NULL AND flagged_at IS NULL;`;

interface WaitRow { ticket_id: string; guild_id: string; channel_id: string; category: string; label: string; opened_at: Date }

/** PostgreSQL storage for ticket answer timers (#77). */
class TicketWaitRepository implements TicketWaitStorage {
  public constructor(private readonly pool: Pool) {}

  public async initialize(): Promise<void> {
    await this.pool.query(CREATE_TABLE);
  }

  public async track(ticket: Omit<WaitingTicket, "label">): Promise<void> {
    await this.pool.query(
      "INSERT INTO bot_ticket_waits (ticket_id, guild_id, channel_id, category, opened_at) VALUES ($1, $2, $3, $4, $5) ON CONFLICT (ticket_id) DO NOTHING",
      [ticket.ticketId, ticket.guildId, ticket.channelId, ticket.category, ticket.openedAt],
    );
  }

  public async waitingChannels(): Promise<WaitingChannel[]> {
    const result = await this.pool.query<{ channel_id: string; opener_id: string; category: string }>(
      "SELECT w.channel_id, t.opener_id, w.category FROM bot_ticket_waits w JOIN tickets t ON t.id = w.ticket_id WHERE w.answered_at IS NULL AND t.status = 'open'",
    );
    return result.rows.map((row) => ({ channelId: row.channel_id, openerId: row.opener_id, category: row.category }));
  }

  public async markAnswered(channelId: string, at: Date): Promise<boolean> {
    const result = await this.pool.query("UPDATE bot_ticket_waits SET answered_at = $2 WHERE channel_id = $1 AND answered_at IS NULL", [channelId, at]);
    return (result.rowCount ?? 0) > 0;
  }

  public async claimOverdue(before: Date, limit: number): Promise<WaitingTicket[]> {
    // One statement: the rows are chosen and marked together, so a second pass (or a restart) never flags them again.
    const result = await this.pool.query<WaitRow>(
      `UPDATE bot_ticket_waits w SET flagged_at = NOW()
       FROM tickets t
       WHERE t.id = w.ticket_id AND w.ticket_id IN (
         SELECT w2.ticket_id FROM bot_ticket_waits w2 JOIN tickets t2 ON t2.id = w2.ticket_id
         WHERE w2.answered_at IS NULL AND w2.flagged_at IS NULL AND t2.status = 'open' AND w2.opened_at < $1
         ORDER BY w2.opened_at LIMIT $2 FOR UPDATE OF w2 SKIP LOCKED)
       RETURNING w.ticket_id, w.guild_id, w.channel_id, w.category, t.category AS label, w.opened_at`,
      [before, limit],
    );
    return result.rows
      .map((row) => ({ ticketId: Number(row.ticket_id), guildId: row.guild_id, channelId: row.channel_id, category: row.category, label: row.label, openedAt: row.opened_at }))
      .sort((a, b) => a.openedAt.getTime() - b.openedAt.getTime());
  }
}

export { TicketWaitRepository, type TicketWaitStorage, type WaitingChannel, type WaitingTicket };
