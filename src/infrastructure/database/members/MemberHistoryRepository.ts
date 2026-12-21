import type { Pool } from "pg";

interface KnownUser {
  userId: string;
  /** Null when only the ID was stored. */
  tag: string | null;
}

/**
 * Read-only: everyone the bot has stored something for in a guild. There is no members table, so this is the only trace
 * of people who left before their join and leave were logged.
 */
class MemberHistoryRepository {
  public constructor(private readonly pool: Pick<Pool, "query">) {}

  /** From the message archive and leveling. A table that doesn't exist (feature never enabled) adds nobody. */
  public async knownUsers(guildId: string): Promise<KnownUser[]> {
    const known = new Map<string, string | null>();
    for (const sql of [
      "SELECT DISTINCT ON (author_id) author_id AS user_id, author_tag AS tag FROM bot_discord_messages WHERE guild_id = $1 AND NOT is_bot AND webhook_id IS NULL ORDER BY author_id, created_at DESC",
      "SELECT user_id, NULL AS tag FROM community_levels WHERE guild_id = $1",
    ]) {
      try {
        const { rows } = await this.pool.query<{ user_id: string; tag: string | null }>(sql, [guildId]);
        for (const row of rows) if (/^\d{15,25}$/.test(row.user_id)) known.set(row.user_id, known.get(row.user_id) ?? row.tag);
      } catch (error: unknown) {
        if ((error as { code?: string }).code !== "42P01") throw error;
      }
    }
    return [...known].map(([userId, tag]) => ({ userId, tag }));
  }
}

export { MemberHistoryRepository };
export type { KnownUser };
