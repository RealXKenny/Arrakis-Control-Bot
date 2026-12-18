import type { Pool } from "pg";

interface Poll {
  id: number;
  guildId: string;
  channelId: string;
  messageId: string | null;
  hostId: string;
  question: string;
  /** 2 to 10 answers, in the order they were given. */
  options: string[];
  /** Only members with this role can vote; null for everyone. */
  roleId: string | null;
  createdAt: Date;
  endsAt: Date;
  ended: boolean;
  closedAt: Date | null;
}

interface NewPoll { guildId: string; channelId: string; hostId: string; question: string; options: readonly string[]; roleId: string | null; endsAt: Date }

/** What a vote did: a first vote, a moved vote, the same answer again, or nothing because the poll is closed. */
type VoteOutcome = "voted" | "moved" | "same" | "closed";

interface PollStorage {
  initialize(): Promise<void>;
  create(poll: NewPoll): Promise<Poll>;
  setMessage(id: number, messageId: string): Promise<void>;
  get(guildId: string, id: number): Promise<Poll | null>;
  listActive(guildId: string, limit: number): Promise<Poll[]>;
  countActive(guildId: string): Promise<number>;
  /** Records the member's one vote, or moves it to another answer, while the poll is open. */
  vote(id: number, userId: string, option: number): Promise<VoteOutcome>;
  /** Votes per answer, in answer order. */
  tally(id: number, optionCount: number): Promise<number[]>;
  /** Marks due polls as ended and returns them, so each closes once even with several shards. */
  claimDue(guildIds: readonly string[], now: Date, limit: number): Promise<Poll[]>;
  endNow(guildId: string, id: number): Promise<Poll | null>;
}

interface PollRow { id: string; guild_id: string; channel_id: string; message_id: string | null; host_id: string; question: string; options: string[]; required_role_id: string | null; created_at: Date; ends_at: Date; ended: boolean; closed_at: Date | null }

const COLUMNS = "id, guild_id, channel_id, message_id, host_id, question, options, required_role_id, created_at, ends_at, ended, closed_at";

function toPoll(row: PollRow): Poll {
  return {
    id: Number(row.id),
    guildId: row.guild_id,
    channelId: row.channel_id,
    messageId: row.message_id,
    hostId: row.host_id,
    question: row.question,
    options: row.options ?? [],
    roleId: row.required_role_id,
    createdAt: new Date(row.created_at),
    endsAt: new Date(row.ends_at),
    ended: row.ended,
    closedAt: row.closed_at ? new Date(row.closed_at) : null,
  };
}

const CREATE_TABLES = `CREATE TABLE IF NOT EXISTS bot_polls (
  id BIGSERIAL PRIMARY KEY,
  guild_id TEXT NOT NULL,
  channel_id TEXT NOT NULL,
  message_id TEXT,
  host_id TEXT NOT NULL,
  question TEXT NOT NULL,
  options TEXT[] NOT NULL,
  required_role_id TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  ends_at TIMESTAMPTZ NOT NULL,
  ended BOOLEAN NOT NULL DEFAULT FALSE,
  closed_at TIMESTAMPTZ
);
CREATE INDEX IF NOT EXISTS bot_polls_due_idx ON bot_polls (ended, ends_at);
CREATE TABLE IF NOT EXISTS bot_poll_votes (
  poll_id BIGINT NOT NULL REFERENCES bot_polls (id) ON DELETE CASCADE,
  user_id TEXT NOT NULL,
  option_index SMALLINT NOT NULL,
  voted_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (poll_id, user_id)
);`;

/**
 * Community polls (#104). Created by `initialize` only (no numbered migration), like giveaways: new and additive, so
 * an automatic rollback to an older release still starts and simply ignores the tables. The primary key on
 * `(poll_id, user_id)` is what makes it one vote per member; moving a vote updates that row. Manual cleanup after a
 * permanent rollback: `DROP TABLE bot_poll_votes; DROP TABLE bot_polls;`
 */
class PollRepository implements PollStorage {
  public constructor(private readonly pool: Pool) {}

  public async initialize(): Promise<void> {
    await this.pool.query(CREATE_TABLES);
  }

  public async create(poll: NewPoll): Promise<Poll> {
    const result = await this.pool.query<PollRow>(
      `INSERT INTO bot_polls (guild_id, channel_id, host_id, question, options, required_role_id, ends_at) VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING ${COLUMNS}`,
      [poll.guildId, poll.channelId, poll.hostId, poll.question, [...poll.options], poll.roleId, poll.endsAt],
    );
    return toPoll(result.rows[0]!);
  }

  public async setMessage(id: number, messageId: string): Promise<void> {
    await this.pool.query("UPDATE bot_polls SET message_id=$2 WHERE id=$1", [id, messageId]);
  }

  public async get(guildId: string, id: number): Promise<Poll | null> {
    const result = await this.pool.query<PollRow>(`SELECT ${COLUMNS} FROM bot_polls WHERE guild_id=$1 AND id=$2`, [guildId, id]);
    return result.rows[0] ? toPoll(result.rows[0]) : null;
  }

  public async listActive(guildId: string, limit: number): Promise<Poll[]> {
    const result = await this.pool.query<PollRow>(`SELECT ${COLUMNS} FROM bot_polls WHERE guild_id=$1 AND ended=FALSE ORDER BY ends_at, id LIMIT $2`, [guildId, limit]);
    return result.rows.map(toPoll);
  }

  public async countActive(guildId: string): Promise<number> {
    const result = await this.pool.query<{ count: string }>("SELECT COUNT(*)::text AS count FROM bot_polls WHERE guild_id=$1 AND ended=FALSE", [guildId]);
    return Number(result.rows[0]?.count ?? 0);
  }

  public async vote(id: number, userId: string, option: number): Promise<VoteOutcome> {
    // One statement: the open check and the write happen together, so a vote cannot land after the poll was claimed
    // as ended by another shard. `previous` is the answer before this vote (NULL for a first vote).
    const result = await this.pool.query<{ previous: number | null }>(
      `WITH open AS (
         SELECT id FROM bot_polls WHERE id=$1 AND ended=FALSE AND ends_at > NOW() AND $3 < cardinality(options)
       ), old AS (
         SELECT option_index FROM bot_poll_votes WHERE poll_id=$1 AND user_id=$2
       )
       INSERT INTO bot_poll_votes (poll_id, user_id, option_index)
       SELECT id, $2, $3 FROM open
       ON CONFLICT (poll_id, user_id) DO UPDATE SET option_index=EXCLUDED.option_index, voted_at=NOW()
       RETURNING (SELECT option_index FROM old) AS previous`,
      [id, userId, option],
    );
    const row = result.rows[0];
    if (!row) return "closed";
    if (row.previous === null || row.previous === undefined) return "voted";
    return Number(row.previous) === option ? "same" : "moved";
  }

  public async tally(id: number, optionCount: number): Promise<number[]> {
    const result = await this.pool.query<{ option_index: number; votes: string }>(
      "SELECT option_index, COUNT(*)::text AS votes FROM bot_poll_votes WHERE poll_id=$1 GROUP BY option_index",
      [id],
    );
    const counts = Array.from({ length: optionCount }, () => 0);
    for (const row of result.rows) {
      const index = Number(row.option_index);
      if (index >= 0 && index < optionCount) counts[index] = Number(row.votes);
    }
    return counts;
  }

  public async claimDue(guildIds: readonly string[], now: Date, limit: number): Promise<Poll[]> {
    const result = await this.pool.query<PollRow>(
      `UPDATE bot_polls SET ended=TRUE, closed_at=NOW() WHERE id IN (
         SELECT id FROM bot_polls WHERE ended=FALSE AND ends_at <= $1 AND guild_id = ANY($2::text[]) ORDER BY ends_at LIMIT $3 FOR UPDATE SKIP LOCKED
       ) RETURNING ${COLUMNS}`,
      [now, [...guildIds], limit],
    );
    return result.rows.map(toPoll);
  }

  public async endNow(guildId: string, id: number): Promise<Poll | null> {
    const result = await this.pool.query<PollRow>(`UPDATE bot_polls SET ended=TRUE, closed_at=NOW() WHERE guild_id=$1 AND id=$2 AND ended=FALSE RETURNING ${COLUMNS}`, [guildId, id]);
    return result.rows[0] ? toPoll(result.rows[0]) : null;
  }
}

export { PollRepository };
export type { NewPoll, Poll, PollStorage, VoteOutcome };
