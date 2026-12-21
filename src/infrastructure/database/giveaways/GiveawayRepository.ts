import type { Pool } from "pg";

import type { GiveawayRules } from "../../../modules/community/giveaways/giveawayRules.js";

interface Giveaway {
  id: number;
  guildId: string;
  channelId: string;
  messageId: string | null;
  hostId: string;
  prize: string;
  winnerCount: number;
  endsAt: Date;
  ended: boolean;
  winnerIds: string[];
  /** When a scheduled giveaway is posted; null for giveaways posted straight away. */
  startsAt: Date | null;
  /** False until a scheduled giveaway's post has gone up; entries and the draw wait for it. */
  posted: boolean;
  /** Entry rules (#89); all off for giveaways created before 2.1.1. */
  rules: GiveawayRules;
}

interface NewGiveaway { guildId: string; channelId: string; hostId: string; prize: string; winnerCount: number; endsAt: Date; startsAt?: Date | null; rules?: GiveawayRules }

/** One staff reroll, kept so rerolls can be reviewed later (#89). `replacedId` is null when a winner was added instead. */
interface GiveawayReroll { giveawayId: number; guildId: string; staffId: string; replacedId: string | null; winnerId: string | null }

interface GiveawayStorage {
  initialize(): Promise<void>;
  create(giveaway: NewGiveaway): Promise<Giveaway>;
  setMessage(id: number, messageId: string): Promise<void>;
  get(guildId: string, id: number): Promise<Giveaway | null>;
  listActive(guildId: string, limit: number): Promise<Giveaway[]>;
  countActive(guildId: string): Promise<number>;
  /** Adds the member, or removes them when already entered. Returns true when they are now entered; null when the giveaway is over. */
  toggleEntry(id: number, userId: string): Promise<boolean | null>;
  countEntries(id: number): Promise<number>;
  entrants(id: number, limit: number): Promise<string[]>;
  /** Marks due giveaways (or one giveaway, with `id`) as ended and returns them, so each is drawn once even with several shards. */
  claimDue(guildIds: readonly string[], now: Date, limit: number): Promise<Giveaway[]>;
  endNow(guildId: string, id: number): Promise<Giveaway | null>;
  setWinners(id: number, winnerIds: readonly string[]): Promise<void>;
  /** Marks scheduled giveaways whose start time has come as posted and returns them, so each is posted once even with several shards. */
  claimStarts(guildIds: readonly string[], now: Date, limit: number): Promise<Giveaway[]>;
  /** Whether the member has entered; lets the service check entry rules only for joining, never for leaving. */
  hasEntry(id: number, userId: string): Promise<boolean>;
  /** Records a reroll in bot_giveaway_rerolls. */
  logReroll(reroll: GiveawayReroll): Promise<void>;
  /** Members a reroll took a win away from, so a later reroll never hands it back to them. */
  replacedWinners(id: number): Promise<string[]>;
}

interface GiveawayRow { id: string; guild_id: string; channel_id: string; message_id: string | null; host_id: string; prize: string; winner_count: number; ends_at: Date; ended: boolean; winner_ids: string[] | null; starts_at: Date | null; posted: boolean | null; require_linked: boolean | null; min_level: number | null; required_role_id: string | null }

const COLUMNS = "id, guild_id, channel_id, message_id, host_id, prize, winner_count, ends_at, ended, winner_ids, starts_at, posted, require_linked, min_level, required_role_id";

function toGiveaway(row: GiveawayRow): Giveaway {
  return { id: Number(row.id), guildId: row.guild_id, channelId: row.channel_id, messageId: row.message_id, hostId: row.host_id, prize: row.prize, winnerCount: Number(row.winner_count), endsAt: new Date(row.ends_at), ended: row.ended, winnerIds: row.winner_ids ?? [], startsAt: row.starts_at ? new Date(row.starts_at) : null, posted: row.posted ?? true, rules: { requireLinked: row.require_linked === true, minLevel: row.min_level === null || row.min_level === undefined ? null : Number(row.min_level), roleId: row.required_role_id ?? null } };
}

const CREATE_TABLES = `CREATE TABLE IF NOT EXISTS bot_giveaways (
  id BIGSERIAL PRIMARY KEY,
  guild_id TEXT NOT NULL,
  channel_id TEXT NOT NULL,
  message_id TEXT,
  host_id TEXT NOT NULL,
  prize TEXT NOT NULL,
  winner_count INTEGER NOT NULL,
  ends_at TIMESTAMPTZ NOT NULL,
  ended BOOLEAN NOT NULL DEFAULT FALSE,
  winner_ids TEXT[] NOT NULL DEFAULT '{}',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS bot_giveaways_due_idx ON bot_giveaways (ended, ends_at);
CREATE TABLE IF NOT EXISTS bot_giveaway_entries (
  giveaway_id BIGINT NOT NULL REFERENCES bot_giveaways (id) ON DELETE CASCADE,
  user_id TEXT NOT NULL,
  entered_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (giveaway_id, user_id)
);
ALTER TABLE bot_giveaways ADD COLUMN IF NOT EXISTS starts_at TIMESTAMPTZ;
ALTER TABLE bot_giveaways ADD COLUMN IF NOT EXISTS posted BOOLEAN NOT NULL DEFAULT TRUE;
CREATE INDEX IF NOT EXISTS bot_giveaways_start_idx ON bot_giveaways (posted, starts_at) WHERE posted = FALSE;
ALTER TABLE bot_giveaways ADD COLUMN IF NOT EXISTS require_linked BOOLEAN NOT NULL DEFAULT FALSE;
ALTER TABLE bot_giveaways ADD COLUMN IF NOT EXISTS min_level INTEGER;
ALTER TABLE bot_giveaways ADD COLUMN IF NOT EXISTS required_role_id TEXT;
CREATE TABLE IF NOT EXISTS bot_giveaway_rerolls (
  id BIGSERIAL PRIMARY KEY,
  giveaway_id BIGINT NOT NULL REFERENCES bot_giveaways (id) ON DELETE CASCADE,
  guild_id TEXT NOT NULL,
  staff_id TEXT NOT NULL,
  replaced_id TEXT,
  winner_id TEXT,
  rerolled_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS bot_giveaway_rerolls_giveaway_idx ON bot_giveaway_rerolls (giveaway_id, rerolled_at);`;

/**
 * Created by `initialize` only (no numbered migration), like the reminders table: new and additive, so an automatic
 * rollback to an older release still starts. `starts_at` and `posted` (scheduled giveaways) are added the same way; existing
 * rows read as posted. 2.1.1 (#89) adds the entry rule columns (`require_linked` defaults to false, `min_level` and
 * `required_role_id` are nullable, so old rows have no rules and older releases simply ignore them) and the
 * `bot_giveaway_rerolls` log; rolling back leaves both unused. Manual cleanup after a permanent rollback:
 * `DROP TABLE bot_giveaway_rerolls; ALTER TABLE bot_giveaways DROP COLUMN require_linked, DROP COLUMN min_level, DROP COLUMN required_role_id;`
 */
class GiveawayRepository implements GiveawayStorage {
  public constructor(private readonly pool: Pool) {}

  public async initialize(): Promise<void> {
    await this.pool.query(CREATE_TABLES);
  }

  public async create(giveaway: NewGiveaway): Promise<Giveaway> {
    const result = await this.pool.query<GiveawayRow>(
      `INSERT INTO bot_giveaways (guild_id, channel_id, host_id, prize, winner_count, ends_at, starts_at, posted, require_linked, min_level, required_role_id) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) RETURNING ${COLUMNS}`,
      [giveaway.guildId, giveaway.channelId, giveaway.hostId, giveaway.prize, giveaway.winnerCount, giveaway.endsAt, giveaway.startsAt ?? null, !giveaway.startsAt, giveaway.rules?.requireLinked ?? false, giveaway.rules?.minLevel ?? null, giveaway.rules?.roleId ?? null],
    );
    return toGiveaway(result.rows[0]!);
  }

  public async setMessage(id: number, messageId: string): Promise<void> {
    await this.pool.query("UPDATE bot_giveaways SET message_id=$2 WHERE id=$1", [id, messageId]);
  }

  public async get(guildId: string, id: number): Promise<Giveaway | null> {
    const result = await this.pool.query<GiveawayRow>(`SELECT ${COLUMNS} FROM bot_giveaways WHERE guild_id=$1 AND id=$2`, [guildId, id]);
    return result.rows[0] ? toGiveaway(result.rows[0]) : null;
  }

  public async listActive(guildId: string, limit: number): Promise<Giveaway[]> {
    const result = await this.pool.query<GiveawayRow>(`SELECT ${COLUMNS} FROM bot_giveaways WHERE guild_id=$1 AND ended=FALSE ORDER BY ends_at, id LIMIT $2`, [guildId, limit]);
    return result.rows.map(toGiveaway);
  }

  public async countActive(guildId: string): Promise<number> {
    const result = await this.pool.query<{ count: string }>("SELECT COUNT(*)::text AS count FROM bot_giveaways WHERE guild_id=$1 AND ended=FALSE", [guildId]);
    return Number(result.rows[0]?.count ?? 0);
  }

  public async toggleEntry(id: number, userId: string): Promise<boolean | null> {
    const open = await this.pool.query("SELECT 1 FROM bot_giveaways WHERE id=$1 AND ended=FALSE AND posted=TRUE AND ends_at > NOW()", [id]);
    if (!open.rowCount) return null;
    const inserted = await this.pool.query("INSERT INTO bot_giveaway_entries (giveaway_id, user_id) VALUES ($1,$2) ON CONFLICT DO NOTHING", [id, userId]);
    if (inserted.rowCount) return true;
    await this.pool.query("DELETE FROM bot_giveaway_entries WHERE giveaway_id=$1 AND user_id=$2", [id, userId]);
    return false;
  }

  public async countEntries(id: number): Promise<number> {
    const result = await this.pool.query<{ count: string }>("SELECT COUNT(*)::text AS count FROM bot_giveaway_entries WHERE giveaway_id=$1", [id]);
    return Number(result.rows[0]?.count ?? 0);
  }

  public async entrants(id: number, limit: number): Promise<string[]> {
    const result = await this.pool.query<{ user_id: string }>("SELECT user_id FROM bot_giveaway_entries WHERE giveaway_id=$1 ORDER BY entered_at LIMIT $2", [id, limit]);
    return result.rows.map((row) => row.user_id);
  }

  public async claimDue(guildIds: readonly string[], now: Date, limit: number): Promise<Giveaway[]> {
    const result = await this.pool.query<GiveawayRow>(
      `UPDATE bot_giveaways SET ended=TRUE WHERE id IN (
         SELECT id FROM bot_giveaways WHERE ended=FALSE AND posted=TRUE AND ends_at <= $1 AND guild_id = ANY($2::text[]) ORDER BY ends_at LIMIT $3 FOR UPDATE SKIP LOCKED
       ) RETURNING ${COLUMNS}`,
      [now, [...guildIds], limit],
    );
    return result.rows.map(toGiveaway);
  }

  public async endNow(guildId: string, id: number): Promise<Giveaway | null> {
    const result = await this.pool.query<GiveawayRow>(`UPDATE bot_giveaways SET ended=TRUE WHERE guild_id=$1 AND id=$2 AND ended=FALSE RETURNING ${COLUMNS}`, [guildId, id]);
    return result.rows[0] ? toGiveaway(result.rows[0]) : null;
  }

  public async setWinners(id: number, winnerIds: readonly string[]): Promise<void> {
    await this.pool.query("UPDATE bot_giveaways SET winner_ids=$2 WHERE id=$1", [id, [...winnerIds]]);
  }

  public async claimStarts(guildIds: readonly string[], now: Date, limit: number): Promise<Giveaway[]> {
    const result = await this.pool.query<GiveawayRow>(
      `UPDATE bot_giveaways SET posted=TRUE WHERE id IN (
         SELECT id FROM bot_giveaways WHERE posted=FALSE AND ended=FALSE AND starts_at <= $1 AND guild_id = ANY($2::text[]) ORDER BY starts_at LIMIT $3 FOR UPDATE SKIP LOCKED
       ) RETURNING ${COLUMNS}`,
      [now, [...guildIds], limit],
    );
    return result.rows.map(toGiveaway);
  }

  public async hasEntry(id: number, userId: string): Promise<boolean> {
    const result = await this.pool.query("SELECT 1 FROM bot_giveaway_entries WHERE giveaway_id=$1 AND user_id=$2", [id, userId]);
    return Boolean(result.rowCount);
  }

  public async logReroll(reroll: GiveawayReroll): Promise<void> {
    await this.pool.query(
      "INSERT INTO bot_giveaway_rerolls (giveaway_id, guild_id, staff_id, replaced_id, winner_id) VALUES ($1,$2,$3,$4,$5)",
      [reroll.giveawayId, reroll.guildId, reroll.staffId, reroll.replacedId, reroll.winnerId],
    );
  }

  public async replacedWinners(id: number): Promise<string[]> {
    const result = await this.pool.query<{ replaced_id: string }>("SELECT DISTINCT replaced_id FROM bot_giveaway_rerolls WHERE giveaway_id=$1 AND replaced_id IS NOT NULL", [id]);
    return result.rows.map((row) => row.replaced_id);
  }
}

export { GiveawayRepository };
export type { Giveaway, GiveawayReroll, GiveawayStorage, NewGiveaway };
