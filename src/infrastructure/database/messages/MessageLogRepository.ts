import type { Pool } from "pg";

/** What a staff search asks for (#106). Every filter is optional except the server. */
interface MessageLogFilter {
  guildId: string;
  kind: "deleted" | "edited" | "both";
  authorId?: string | null;
  channelId?: string | null;
  /** Changes at or after this time. */
  from?: Date | null;
  /** Changes before this time. */
  to?: Date | null;
  /** Rows to return. */
  limit: number;
  /** Rows to skip, for pages. */
  offset: number;
}

/** One deleted message or one edit, newest first. */
interface MessageLogEntry {
  kind: "deleted" | "edited";
  messageId: string;
  channelId: string;
  authorId: string;
  authorTag: string;
  /** When the message was deleted or edited. */
  at: Date;
  /** The deleted text, or the text before the edit. */
  before: string;
  /** The text after the edit; null for a deletion. */
  after: string | null;
  attachments: number;
}

interface MessageLogSearch {
  search(filter: MessageLogFilter): Promise<{ entries: MessageLogEntry[]; more: boolean }>;
}

/**
 * The SQL for a search, as text and values. Deleted messages come from `bot_discord_messages.deleted_at`, edits from
 * `bot_discord_message_edits` joined to their message for the server, author and channel. Bot and webhook messages
 * (relayed game chat) are left out, like in the activity log. One row more than the limit is asked for, to tell
 * whether there is a next page.
 */
function buildMessageLogQuery(filter: MessageLogFilter): { text: string; values: unknown[] } {
  const values: unknown[] = [filter.guildId];
  const shared: string[] = ["m.guild_id = $1", "m.is_bot = false", "m.webhook_id IS NULL"];
  if (filter.authorId) shared.push(`m.author_id = $${values.push(filter.authorId)}`);
  if (filter.channelId) shared.push(`m.channel_id = $${values.push(filter.channelId)}`);
  const range = (column: string) => [
    ...(filter.from ? [`${column} >= $${values.push(filter.from)}`] : []),
    ...(filter.to ? [`${column} < $${values.push(filter.to)}`] : []),
  ];
  const parts: string[] = [];
  if (filter.kind !== "edited") {
    parts.push(`SELECT 'deleted' AS kind, m.message_id, m.channel_id, m.author_id, m.author_tag, m.deleted_at AS at,
        m.content AS before, NULL::text AS after, COALESCE(jsonb_array_length(m.metadata->'attachments'), 0) AS attachments
      FROM bot_discord_messages m
      WHERE ${[...shared, "m.deleted_at IS NOT NULL", ...range("m.deleted_at")].join(" AND ")}`);
  }
  if (filter.kind !== "deleted") {
    parts.push(`SELECT 'edited' AS kind, m.message_id, m.channel_id, m.author_id, m.author_tag, e.edited_at AS at,
        e.before_content AS before, e.after_content AS after, COALESCE(jsonb_array_length(e.after_metadata->'attachments'), 0) AS attachments
      FROM bot_discord_message_edits e JOIN bot_discord_messages m ON m.message_id = e.message_id
      WHERE ${[...shared, ...range("e.edited_at")].join(" AND ")}`);
  }
  const limit = values.push(filter.limit + 1);
  const offset = values.push(filter.offset);
  return { text: `${parts.join("\nUNION ALL\n")}\nORDER BY at DESC, message_id DESC LIMIT $${limit} OFFSET $${offset}`, values };
}

interface MessageLogRow {
  kind: "deleted" | "edited";
  message_id: string;
  channel_id: string;
  author_id: string;
  author_tag: string;
  at: Date;
  before: string;
  after: string | null;
  attachments: number | string;
}

/**
 * Staff search over the message archive (#106). Reads the tables `MessageArchiveRepository` writes; it never writes.
 * How long messages are kept is `MESSAGE_ARCHIVE_RETENTION_DAYS` (the archive's own purge).
 */
class MessageLogRepository implements MessageLogSearch {
  public constructor(private readonly pool: Pool) {}

  public async search(filter: MessageLogFilter): Promise<{ entries: MessageLogEntry[]; more: boolean }> {
    const { text, values } = buildMessageLogQuery(filter);
    const result = await this.pool.query<MessageLogRow>(text, values);
    const rows = result.rows.slice(0, filter.limit);
    return {
      more: result.rows.length > filter.limit,
      entries: rows.map((row) => ({
        kind: row.kind,
        messageId: row.message_id,
        channelId: row.channel_id,
        authorId: row.author_id,
        authorTag: row.author_tag,
        at: row.at,
        before: row.before,
        after: row.after,
        attachments: Number(row.attachments) || 0,
      })),
    };
  }
}

export { MessageLogRepository, buildMessageLogQuery, type MessageLogEntry, type MessageLogFilter, type MessageLogSearch };
