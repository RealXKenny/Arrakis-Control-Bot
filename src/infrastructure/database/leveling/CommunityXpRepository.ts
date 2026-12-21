import type { Pool } from "pg";

import type { CommunityXpSettings } from "../../http/dashboard/DashboardCommunityXpClient.js";

export type Boost = CommunityXpSettings["boosts"][number];
export type LevelRoleEntry = CommunityXpSettings["levelRoles"][number];

export interface CommunityXpStorage {
  initialize(): Promise<void>;
  boosts(guildId: string): Promise<Boost[]>;
  /** Makes the stored boosts match staff's list. A running boost that was removed ends now, so its end is announced. */
  saveBoosts(guildId: string, boosts: readonly Boost[], now: number): Promise<void>;
  /** Boosts whose start or end has not been announced yet; each is handed out once, across restarts. */
  claimStarted(guildId: string, now: number): Promise<Boost[]>;
  claimEnded(guildId: string, now: number): Promise<Boost[]>;
  levelRoles(guildId: string): Promise<LevelRoleEntry[]>;
  saveLevelRoles(guildId: string, roles: readonly LevelRoleEntry[]): Promise<void>;
  /** Every member with XP, for bringing roles up to date after staff change them. */
  memberXp(guildId: string): Promise<Array<{ userId: string; xp: number }>>;
}

interface BoostRow {
  boost_id: string;
  starts_at: Date;
  ends_at: Date;
}

const toBoost = (row: BoostRow): Boost => ({ id: row.boost_id, startsAt: row.starts_at.getTime(), endsAt: row.ends_at.getTime() });

export class CommunityXpRepository implements CommunityXpStorage {
  public constructor(private readonly pool: Pool) {}

  public async initialize(): Promise<void> {
    await this.pool.query(`
      CREATE TABLE IF NOT EXISTS community_level_boosts (
        guild_id TEXT NOT NULL,
        boost_id TEXT NOT NULL,
        starts_at TIMESTAMPTZ NOT NULL,
        ends_at TIMESTAMPTZ NOT NULL,
        start_announced BOOLEAN NOT NULL DEFAULT FALSE,
        end_announced BOOLEAN NOT NULL DEFAULT FALSE,
        PRIMARY KEY (guild_id, boost_id)
      );
      CREATE TABLE IF NOT EXISTS community_level_custom_roles (
        guild_id TEXT PRIMARY KEY,
        roles JSONB NOT NULL
      );
    `);
  }

  public async boosts(guildId: string): Promise<Boost[]> {
    const result = await this.pool.query<BoostRow>("SELECT boost_id, starts_at, ends_at FROM community_level_boosts WHERE guild_id = $1", [guildId]);
    return result.rows.map(toBoost);
  }

  public async saveBoosts(guildId: string, boosts: readonly Boost[], now: number): Promise<void> {
    const ids = boosts.map((boost) => boost.id);
    await this.pool.query(
      "DELETE FROM community_level_boosts WHERE guild_id = $1 AND NOT (boost_id = ANY($2::text[])) AND (NOT start_announced OR end_announced)",
      [guildId, ids],
    );
    await this.pool.query(
      "UPDATE community_level_boosts SET ends_at = LEAST(ends_at, $3) WHERE guild_id = $1 AND NOT (boost_id = ANY($2::text[]))",
      [guildId, ids, new Date(now)],
    );
    for (const boost of boosts) {
      await this.pool.query(
        `INSERT INTO community_level_boosts (guild_id, boost_id, starts_at, ends_at) VALUES ($1, $2, $3, $4)
         ON CONFLICT (guild_id, boost_id) DO UPDATE SET starts_at = $3, ends_at = $4`,
        [guildId, boost.id, new Date(boost.startsAt), new Date(boost.endsAt)],
      );
    }
  }

  public async claimStarted(guildId: string, now: number): Promise<Boost[]> {
    const result = await this.pool.query<BoostRow>(
      `UPDATE community_level_boosts SET start_announced = TRUE
       WHERE guild_id = $1 AND NOT start_announced AND starts_at <= $2 AND ends_at > $2
       RETURNING boost_id, starts_at, ends_at`,
      [guildId, new Date(now)],
    );
    return result.rows.map(toBoost);
  }

  public async claimEnded(guildId: string, now: number): Promise<Boost[]> {
    const result = await this.pool.query<BoostRow>(
      `UPDATE community_level_boosts SET end_announced = TRUE
       WHERE guild_id = $1 AND start_announced AND NOT end_announced AND ends_at <= $2
       RETURNING boost_id, starts_at, ends_at`,
      [guildId, new Date(now)],
    );
    return result.rows.map(toBoost);
  }

  public async levelRoles(guildId: string): Promise<LevelRoleEntry[]> {
    const result = await this.pool.query<{ roles: LevelRoleEntry[] }>("SELECT roles FROM community_level_custom_roles WHERE guild_id = $1", [guildId]);
    return result.rows[0]?.roles ?? [];
  }

  public async saveLevelRoles(guildId: string, roles: readonly LevelRoleEntry[]): Promise<void> {
    await this.pool.query(
      `INSERT INTO community_level_custom_roles (guild_id, roles) VALUES ($1, $2::jsonb)
       ON CONFLICT (guild_id) DO UPDATE SET roles = $2::jsonb`,
      [guildId, JSON.stringify(roles)],
    );
  }

  public async memberXp(guildId: string): Promise<Array<{ userId: string; xp: number }>> {
    const result = await this.pool.query<{ user_id: string; xp: string }>("SELECT user_id, xp FROM community_levels WHERE guild_id = $1", [guildId]);
    return result.rows.map((row) => ({ userId: row.user_id, xp: Number(row.xp) }));
  }
}
