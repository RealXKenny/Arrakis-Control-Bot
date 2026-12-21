import type { Pool } from "pg";

/** Why a group post stopped taking members. */
type LfgCloseReason = "full" | "expired" | "host";

/** One `/lfg` group post. */
interface LfgPost {
  id: number;
  guildId: string;
  channelId: string;
  messageId: string | null;
  hostId: string;
  activity: string;
  title: string;
  note: string | null;
  /** Group size, the host included. */
  spots: number;
  roleId: string | null;
  /** Members in the group in join order; the host is always first. */
  memberIds: string[];
  closesAt: Date;
  closed: boolean;
  closedReason: LfgCloseReason | null;
}

interface NewLfgPost {
  guildId: string;
  channelId: string;
  hostId: string;
  activity: string;
  title: string;
  note: string | null;
  spots: number;
  roleId: string | null;
  closesAt: Date;
}

/** What a Join or Leave press did. */
type LfgChange =
  | { kind: "joined" | "left"; post: LfgPost }
  | { kind: "already-in" | "not-in" | "host" | "full" | "closed" | "missing"; post: LfgPost | null };

interface LfgStorage {
  initialize(): Promise<void>;
  create(post: NewLfgPost): Promise<LfgPost>;
  setMessage(id: number, messageId: string): Promise<void>;
  /** Deletes a post whose message could not be sent, so it does not count toward the limits. */
  discard(id: number): Promise<void>;
  get(guildId: string, id: number): Promise<LfgPost | null>;
  countOpenByHost(guildId: string, hostId: string): Promise<number>;
  countOpen(guildId: string): Promise<number>;
  join(guildId: string, id: number, userId: string): Promise<LfgChange>;
  leave(guildId: string, id: number, userId: string): Promise<LfgChange>;
  close(guildId: string, id: number): Promise<LfgPost | null>;
  /** Closes open posts whose time is up and returns them, so each is closed once even with several shards. */
  claimExpired(guildIds: readonly string[], now: Date, limit: number): Promise<LfgPost[]>;
}

const CREATE_TABLE = `CREATE TABLE IF NOT EXISTS bot_lfg_posts (
  id BIGSERIAL PRIMARY KEY,
  guild_id TEXT NOT NULL,
  channel_id TEXT NOT NULL,
  message_id TEXT,
  host_id TEXT NOT NULL,
  activity TEXT NOT NULL,
  title TEXT NOT NULL,
  note TEXT,
  spots INTEGER NOT NULL CHECK (spots BETWEEN 2 AND 25),
  role_id TEXT,
  member_ids TEXT[] NOT NULL,
  closes_at TIMESTAMPTZ NOT NULL,
  closed BOOLEAN NOT NULL DEFAULT FALSE,
  closed_reason TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS bot_lfg_posts_open_idx ON bot_lfg_posts (closes_at) WHERE closed = FALSE;`;

const COLUMNS = "id, guild_id, channel_id, message_id, host_id, activity, title, note, spots, role_id, member_ids, closes_at, closed, closed_reason";

interface LfgRow {
  id: string;
  guild_id: string;
  channel_id: string;
  message_id: string | null;
  host_id: string;
  activity: string;
  title: string;
  note: string | null;
  spots: number;
  role_id: string | null;
  member_ids: string[];
  closes_at: Date;
  closed: boolean;
  closed_reason: string | null;
}

const REASONS: readonly string[] = ["full", "expired", "host"];

function toPost(row: LfgRow): LfgPost {
  return {
    id: Number(row.id),
    guildId: row.guild_id,
    channelId: row.channel_id,
    messageId: row.message_id,
    hostId: row.host_id,
    activity: row.activity,
    title: row.title,
    note: row.note,
    spots: Number(row.spots),
    roleId: row.role_id,
    memberIds: row.member_ids ?? [],
    closesAt: new Date(row.closes_at),
    closed: row.closed,
    closedReason: row.closed_reason && REASONS.includes(row.closed_reason) ? row.closed_reason as LfgCloseReason : null,
  };
}

/**
 * Looking-for-group posts (#51), created by `initialize` only (no numbered migration) like the giveaway table: new and
 * additive, so a rollback to an older release still starts. Join and Leave are single conditional UPDATEs, so two
 * members pressing Join for the last spot at once cannot both get in: the row lock lets one win and the other sees a
 * full post.
 */
class LfgRepository implements LfgStorage {
  public constructor(private readonly pool: Pool) {}

  public async initialize(): Promise<void> {
    await this.pool.query(CREATE_TABLE);
  }

  public async create(post: NewLfgPost): Promise<LfgPost> {
    const result = await this.pool.query<LfgRow>(
      `INSERT INTO bot_lfg_posts (guild_id, channel_id, host_id, activity, title, note, spots, role_id, member_ids, closes_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, ARRAY[$3]::text[], $9) RETURNING ${COLUMNS}`,
      [post.guildId, post.channelId, post.hostId, post.activity, post.title, post.note, post.spots, post.roleId, post.closesAt],
    );
    return toPost(result.rows[0]!);
  }

  public async setMessage(id: number, messageId: string): Promise<void> {
    await this.pool.query("UPDATE bot_lfg_posts SET message_id = $2 WHERE id = $1", [id, messageId]);
  }

  public async discard(id: number): Promise<void> {
    await this.pool.query("DELETE FROM bot_lfg_posts WHERE id = $1 AND message_id IS NULL", [id]);
  }

  public async get(guildId: string, id: number): Promise<LfgPost | null> {
    const result = await this.pool.query<LfgRow>(`SELECT ${COLUMNS} FROM bot_lfg_posts WHERE guild_id = $1 AND id = $2`, [guildId, id]);
    return result.rows[0] ? toPost(result.rows[0]) : null;
  }

  public async countOpenByHost(guildId: string, hostId: string): Promise<number> {
    const result = await this.pool.query<{ count: string }>("SELECT COUNT(*)::text AS count FROM bot_lfg_posts WHERE guild_id = $1 AND host_id = $2 AND closed = FALSE AND closes_at > NOW()", [guildId, hostId]);
    return Number(result.rows[0]?.count ?? 0);
  }

  public async countOpen(guildId: string): Promise<number> {
    const result = await this.pool.query<{ count: string }>("SELECT COUNT(*)::text AS count FROM bot_lfg_posts WHERE guild_id = $1 AND closed = FALSE AND closes_at > NOW()", [guildId]);
    return Number(result.rows[0]?.count ?? 0);
  }

  public async join(guildId: string, id: number, userId: string): Promise<LfgChange> {
    // The last free spot closes the post in the same statement.
    const result = await this.pool.query<LfgRow>(
      `UPDATE bot_lfg_posts SET member_ids = array_append(member_ids, $3),
         closed = cardinality(member_ids) + 1 >= spots,
         closed_reason = CASE WHEN cardinality(member_ids) + 1 >= spots THEN 'full' ELSE closed_reason END
       WHERE guild_id = $1 AND id = $2 AND closed = FALSE AND closes_at > NOW() AND NOT ($3 = ANY(member_ids)) AND cardinality(member_ids) < spots
       RETURNING ${COLUMNS}`,
      [guildId, id, userId],
    );
    if (result.rows[0]) return { kind: "joined", post: toPost(result.rows[0]) };
    const post = await this.get(guildId, id);
    if (!post) return { kind: "missing", post: null };
    if (post.memberIds.includes(userId)) return { kind: "already-in", post };
    if (post.closed && post.closedReason === "full") return { kind: "full", post };
    return { kind: post.closed || post.closesAt.getTime() <= Date.now() ? "closed" : "full", post };
  }

  public async leave(guildId: string, id: number, userId: string): Promise<LfgChange> {
    const result = await this.pool.query<LfgRow>(
      `UPDATE bot_lfg_posts SET member_ids = array_remove(member_ids, $3)
       WHERE guild_id = $1 AND id = $2 AND closed = FALSE AND host_id <> $3 AND $3 = ANY(member_ids)
       RETURNING ${COLUMNS}`,
      [guildId, id, userId],
    );
    if (result.rows[0]) return { kind: "left", post: toPost(result.rows[0]) };
    const post = await this.get(guildId, id);
    if (!post) return { kind: "missing", post: null };
    if (post.hostId === userId) return { kind: "host", post };
    if (post.closed) return { kind: "closed", post };
    return { kind: "not-in", post };
  }

  public async close(guildId: string, id: number): Promise<LfgPost | null> {
    const result = await this.pool.query<LfgRow>(
      `UPDATE bot_lfg_posts SET closed = TRUE, closed_reason = 'host' WHERE guild_id = $1 AND id = $2 AND closed = FALSE RETURNING ${COLUMNS}`,
      [guildId, id],
    );
    return result.rows[0] ? toPost(result.rows[0]) : null;
  }

  public async claimExpired(guildIds: readonly string[], now: Date, limit: number): Promise<LfgPost[]> {
    const result = await this.pool.query<LfgRow>(
      `UPDATE bot_lfg_posts SET closed = TRUE, closed_reason = 'expired' WHERE id IN (
         SELECT id FROM bot_lfg_posts WHERE closed = FALSE AND closes_at <= $1 AND guild_id = ANY($2::text[]) ORDER BY closes_at LIMIT $3 FOR UPDATE SKIP LOCKED
       ) RETURNING ${COLUMNS}`,
      [now, [...guildIds], limit],
    );
    return result.rows.map(toPost);
  }
}

export { LfgRepository };
export type { LfgChange, LfgCloseReason, LfgPost, LfgStorage, NewLfgPost };
