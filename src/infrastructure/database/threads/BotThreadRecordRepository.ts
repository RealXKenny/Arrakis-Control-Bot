import type { Pool } from "pg";

/** Thread IDs the bot's features have saved as theirs (patch notes, guide posts, release announcements). */
interface BotThreadRecords {
  recordedThreadIds(): Promise<Set<string>>;
}

/**
 * Each feature's own table, read only. A table is missing when its feature has never run; that is skipped.
 * A release announcement's receipt is its forum post (thread) ID, or in a text channel the message its notes thread hangs from,
 * which is the same ID as that thread.
 */
const QUERIES: readonly string[] = [
  "SELECT thread_id AS id FROM bot_patch_note_posts WHERE thread_id IS NOT NULL",
  "SELECT thread_id AS id FROM bot_guide_posts",
  "SELECT message_id AS id FROM bot_release_announcements",
];

const UNDEFINED_TABLE = "42P01";

class BotThreadRecordRepository implements BotThreadRecords {
  public constructor(private readonly pool: Pool) {}

  public async recordedThreadIds(): Promise<Set<string>> {
    const ids = new Set<string>();
    for (const query of QUERIES) {
      try {
        const result = await this.pool.query<{ id: string }>(query);
        for (const row of result.rows) ids.add(row.id);
      } catch (error: unknown) {
        if (!isUndefinedTable(error)) throw error;
      }
    }
    return ids;
  }
}

function isUndefinedTable(error: unknown): boolean {
  return typeof error === "object" && error !== null && "code" in error && error.code === UNDEFINED_TABLE;
}

export { BotThreadRecordRepository };
export type { BotThreadRecords };
