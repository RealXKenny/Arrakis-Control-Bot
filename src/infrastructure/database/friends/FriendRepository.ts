import type { Pool } from "pg";

/** A game character as the friend list knows it: the live player list's key, its name and every id the Console gave. */
interface FriendPlayer {
  /** `id:<player id>`, or `name:<account>|<name>` for a row without an id (the live player list's key). */
  key: string;
  name: string;
  /** Every numeric id on the directory row (actor, pawn, player, controller), so a hidden character matches however it is named. */
  ids: string[];
}

interface FriendFollow {
  id: number;
  playerKey: string;
  playerName: string;
  muted: boolean;
}

/** One alert to send: the follower and the friend that logged in. */
interface FriendAlert {
  followId: number;
  userId: string;
  playerName: string;
}

type FollowResult =
  | { kind: "added"; follow: FriendFollow }
  /** Already followed; a muted follow is unmuted. */
  | { kind: "exists"; follow: FriendFollow; unmuted: boolean }
  | { kind: "limit" }
  /** The player chose not to be followed (`/friends hide`). */
  | { kind: "hidden" };

interface FriendStorage {
  initialize(): Promise<void>;
  follow(guildId: string, userId: string, player: FriendPlayer, maxFollows: number): Promise<FollowResult>;
  /** The removed follow's name, or null when the member did not follow that player. */
  unfollow(guildId: string, userId: string, playerKey: string): Promise<string | null>;
  list(guildId: string, userId: string): Promise<FriendFollow[]>;
  /** Mutes or unmutes one of the member's own follows; returns its name, or null when it is not theirs. */
  setMuted(guildId: string, userId: string, followId: number, muted: boolean): Promise<string | null>;
  /** Hides the member's character from being followed and removes every follow of it; returns how many were removed. */
  hide(guildId: string, userId: string, playerIds: readonly string[]): Promise<number>;
  /** True when the member had hidden their character. */
  show(guildId: string, userId: string): Promise<boolean>;
  isHidden(guildId: string, userId: string): Promise<boolean>;
  /** Turns all of the member's friend alerts on or off without changing who they follow. */
  setAlerts(guildId: string, userId: string, on: boolean): Promise<void>;
  alertsOn(guildId: string, userId: string): Promise<boolean>;
  /** True when anyone in the guild follows anyone; the poller skips the Console read otherwise. */
  hasFollows(guildId: string): Promise<boolean>;
  /**
   * Claims the alerts for friends that just came online: one row per follow that is not muted, whose follower has
   * alerts on, whose player has not hidden, and that was not alerted within the cooldown. The claim stamps
   * `last_alert_at` in the same statement, so a restart or a second process never sends the same alert twice.
   */
  claimAlerts(guildId: string, playerKeys: readonly string[], cooldownMinutes: number): Promise<FriendAlert[]>;
}

// Created by the initializer only (no numbered migration), like the other feature tables, so a rollback still starts.
// player_ids keeps every id of the followed row, so a later /friends hide by that player matches whichever id the
// Discord Adapter reports (pawn or controller) through the && (overlap) operator.
const CREATE_TABLES = [
  `CREATE TABLE IF NOT EXISTS bot_friend_follows (
    id BIGSERIAL PRIMARY KEY,
    guild_id TEXT NOT NULL,
    user_id TEXT NOT NULL,
    player_key TEXT NOT NULL,
    player_name TEXT NOT NULL,
    player_ids TEXT[] NOT NULL DEFAULT '{}',
    muted BOOLEAN NOT NULL DEFAULT FALSE,
    last_alert_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE (guild_id, user_id, player_key)
  );`,
  "CREATE INDEX IF NOT EXISTS bot_friend_follows_player ON bot_friend_follows (guild_id, player_key);",
  `CREATE TABLE IF NOT EXISTS bot_friend_hidden (
    guild_id TEXT NOT NULL,
    user_id TEXT NOT NULL,
    player_ids TEXT[] NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    PRIMARY KEY (guild_id, user_id)
  );`,
  `CREATE TABLE IF NOT EXISTS bot_friend_settings (
    guild_id TEXT NOT NULL,
    user_id TEXT NOT NULL,
    alerts_off BOOLEAN NOT NULL DEFAULT FALSE,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    PRIMARY KEY (guild_id, user_id)
  );`,
];

interface FollowRow { id: string; player_key: string; player_name: string; muted: boolean }
const toFollow = (row: FollowRow): FriendFollow => ({ id: Number(row.id), playerKey: row.player_key, playerName: row.player_name, muted: row.muted });

/** PostgreSQL storage for friend online alerts (#67). */
class FriendRepository implements FriendStorage {
  public constructor(private readonly pool: Pool) {}

  public async initialize(): Promise<void> {
    for (const statement of CREATE_TABLES) await this.pool.query(statement);
  }

  /**
   * Adds a follow under a per-member advisory lock, so two `/friends add` at once can't pass the limit. A player who
   * hid themselves is refused before anything is written.
   */
  public async follow(guildId: string, userId: string, player: FriendPlayer, maxFollows: number): Promise<FollowResult> {
    const connection = await this.pool.connect();
    let discard = false;
    try {
      await connection.query("BEGIN");
      await connection.query("SELECT pg_advisory_xact_lock(hashtextextended($1, 0))", [`friend-follows:${guildId}:${userId}`]);
      const hidden = player.ids.length
        ? await connection.query("SELECT 1 FROM bot_friend_hidden WHERE guild_id = $1 AND player_ids && $2::text[] LIMIT 1", [guildId, player.ids])
        : { rows: [] };
      if (hidden.rows.length) {
        await connection.query("ROLLBACK");
        return { kind: "hidden" };
      }
      const existing = await connection.query<FollowRow & { was_muted: boolean }>(
        `UPDATE bot_friend_follows f SET muted = FALSE, player_name = $4, player_ids = $5::text[]
         FROM (SELECT id, muted AS was_muted FROM bot_friend_follows WHERE guild_id = $1 AND user_id = $2 AND player_key = $3) old
         WHERE f.id = old.id RETURNING f.id, f.player_key, f.player_name, f.muted, old.was_muted`,
        [guildId, userId, player.key, player.name, player.ids],
      );
      if (existing.rows[0]) {
        await connection.query("COMMIT");
        return { kind: "exists", follow: toFollow(existing.rows[0]), unmuted: existing.rows[0].was_muted };
      }
      const count = await connection.query<{ count: string }>("SELECT COUNT(*)::text AS count FROM bot_friend_follows WHERE guild_id = $1 AND user_id = $2", [guildId, userId]);
      if (Number(count.rows[0]?.count ?? 0) >= maxFollows) {
        await connection.query("ROLLBACK");
        return { kind: "limit" };
      }
      const inserted = await connection.query<FollowRow>(
        `INSERT INTO bot_friend_follows (guild_id, user_id, player_key, player_name, player_ids)
         VALUES ($1, $2, $3, $4, $5::text[]) RETURNING id, player_key, player_name, muted`,
        [guildId, userId, player.key, player.name, player.ids],
      );
      await connection.query("COMMIT");
      return { kind: "added", follow: toFollow(inserted.rows[0]!) };
    } catch (error) {
      await connection.query("ROLLBACK").catch(() => { discard = true; });
      throw error;
    } finally {
      connection.release(discard);
    }
  }

  public async unfollow(guildId: string, userId: string, playerKey: string): Promise<string | null> {
    const result = await this.pool.query<{ player_name: string }>(
      "DELETE FROM bot_friend_follows WHERE guild_id = $1 AND user_id = $2 AND player_key = $3 RETURNING player_name",
      [guildId, userId, playerKey],
    );
    return result.rows[0]?.player_name ?? null;
  }

  public async list(guildId: string, userId: string): Promise<FriendFollow[]> {
    const result = await this.pool.query<FollowRow>(
      "SELECT id, player_key, player_name, muted FROM bot_friend_follows WHERE guild_id = $1 AND user_id = $2 ORDER BY lower(player_name), id",
      [guildId, userId],
    );
    return result.rows.map(toFollow);
  }

  public async setMuted(guildId: string, userId: string, followId: number, muted: boolean): Promise<string | null> {
    const result = await this.pool.query<{ player_name: string }>(
      "UPDATE bot_friend_follows SET muted = $4 WHERE guild_id = $1 AND user_id = $2 AND id = $3 RETURNING player_name",
      [guildId, userId, followId, muted],
    );
    return result.rows[0]?.player_name ?? null;
  }

  /** Saves the hide and removes the follows in one transaction, so nobody keeps following a hidden player. */
  public async hide(guildId: string, userId: string, playerIds: readonly string[]): Promise<number> {
    const connection = await this.pool.connect();
    let discard = false;
    try {
      await connection.query("BEGIN");
      await connection.query(
        `INSERT INTO bot_friend_hidden (guild_id, user_id, player_ids) VALUES ($1, $2, $3::text[])
         ON CONFLICT (guild_id, user_id) DO UPDATE SET player_ids = EXCLUDED.player_ids, created_at = NOW()`,
        [guildId, userId, playerIds],
      );
      const removed = await connection.query("DELETE FROM bot_friend_follows WHERE guild_id = $1 AND player_ids && $2::text[]", [guildId, playerIds]);
      await connection.query("COMMIT");
      return removed.rowCount ?? 0;
    } catch (error) {
      await connection.query("ROLLBACK").catch(() => { discard = true; });
      throw error;
    } finally {
      connection.release(discard);
    }
  }

  public async show(guildId: string, userId: string): Promise<boolean> {
    const result = await this.pool.query("DELETE FROM bot_friend_hidden WHERE guild_id = $1 AND user_id = $2", [guildId, userId]);
    return (result.rowCount ?? 0) > 0;
  }

  public async isHidden(guildId: string, userId: string): Promise<boolean> {
    const result = await this.pool.query("SELECT 1 FROM bot_friend_hidden WHERE guild_id = $1 AND user_id = $2", [guildId, userId]);
    return result.rows.length > 0;
  }

  public async setAlerts(guildId: string, userId: string, on: boolean): Promise<void> {
    await this.pool.query(
      `INSERT INTO bot_friend_settings (guild_id, user_id, alerts_off) VALUES ($1, $2, $3)
       ON CONFLICT (guild_id, user_id) DO UPDATE SET alerts_off = EXCLUDED.alerts_off, updated_at = NOW()`,
      [guildId, userId, !on],
    );
  }

  public async alertsOn(guildId: string, userId: string): Promise<boolean> {
    const result = await this.pool.query<{ alerts_off: boolean }>("SELECT alerts_off FROM bot_friend_settings WHERE guild_id = $1 AND user_id = $2", [guildId, userId]);
    return result.rows[0]?.alerts_off !== true;
  }

  public async hasFollows(guildId: string): Promise<boolean> {
    const result = await this.pool.query("SELECT 1 FROM bot_friend_follows WHERE guild_id = $1 AND NOT muted LIMIT 1", [guildId]);
    return result.rows.length > 0;
  }

  public async claimAlerts(guildId: string, playerKeys: readonly string[], cooldownMinutes: number): Promise<FriendAlert[]> {
    if (!playerKeys.length) return [];
    const result = await this.pool.query<{ id: string; user_id: string; player_name: string }>(
      `UPDATE bot_friend_follows f SET last_alert_at = NOW()
       WHERE f.guild_id = $1 AND f.player_key = ANY($2::text[]) AND NOT f.muted
         AND (f.last_alert_at IS NULL OR f.last_alert_at < NOW() - make_interval(mins => $3::int))
         AND NOT EXISTS (SELECT 1 FROM bot_friend_settings s WHERE s.guild_id = f.guild_id AND s.user_id = f.user_id AND s.alerts_off)
         AND NOT EXISTS (SELECT 1 FROM bot_friend_hidden h WHERE h.guild_id = f.guild_id AND h.player_ids && f.player_ids)
       RETURNING f.id, f.user_id, f.player_name`,
      [guildId, playerKeys, cooldownMinutes],
    );
    return result.rows.map((row) => ({ followId: Number(row.id), userId: row.user_id, playerName: row.player_name }));
  }
}

export { FriendRepository, type FollowResult, type FriendAlert, type FriendFollow, type FriendPlayer, type FriendStorage };
