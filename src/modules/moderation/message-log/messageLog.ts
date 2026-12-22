import { easternMidnight } from "../../../shared/time/eastern.js";
import { escapeMarkdown } from "discord.js";

import type { MessageLogEntry } from "../../../infrastructure/database/messages/MessageLogRepository.js";

/**
 * Deleted and edited message log (#106, April 2027 roadmap): pure parts of the staff search.
 *
 * The bot already archives every message in PostgreSQL and posts deletions and edits to the activity log channel;
 * this lets staff search that archive by member, channel and date instead of scrolling the channel. Dates are whole
 * New York days, so "from 2027-04-01 to 2027-04-02" covers both days.
 */

/** Results per page: each shows up to two message texts, and a reply holds about 3,000 characters. */
const PAGE_SIZE = 5;
const TEXT_LIMIT = 220;

/** `YYYY-MM-DD` as the start of that New York day, or null for anything else (including dates such as 2027-02-30). */
function parseDay(value: string | null | undefined): Date | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value?.trim() ?? "");
  if (!match) return null;
  const date = new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3])));
  return date.toISOString().slice(0, 10) === value!.trim() ? new Date(easternMidnight(Number(match[1]), Number(match[2]), Number(match[3]))) : null;
}

/** Message text made safe for a staff reply: Markdown escaped, mentions defused, one line, shortened. */
function quote(text: string): string {
  const flat = text.replace(/\s+/g, " ").trim();
  if (!flat) return "*[no text]*";
  const cut = flat.length > TEXT_LIMIT ? `${flat.slice(0, TEXT_LIMIT - 1)}…` : flat;
  return escapeMarkdown(cut).replace(/@/g, "@\u200b");
}

/** One result as lines: what happened, who, where and when, then the text (before and after for an edit). */
function formatEntry(entry: MessageLogEntry, guildId: string): string[] {
  const when = `<t:${Math.floor(entry.at.getTime() / 1000)}:f>`;
  const who = `<@${entry.authorId}> (${escapeMarkdown(entry.authorTag)})`;
  const files = entry.attachments ? ` · ${entry.attachments} attachment${entry.attachments === 1 ? "" : "s"}` : "";
  if (entry.kind === "deleted") {
    return [`🗑️ **Deleted** · ${who} in <#${entry.channelId}> · ${when}${files}`, `> ${quote(entry.before)}`];
  }
  return [
    `✏️ **Edited** · ${who} in <#${entry.channelId}> · ${when}${files} · [jump](<https://discord.com/channels/${guildId}/${entry.channelId}/${entry.messageId}>)`,
    `> **Before:** ${quote(entry.before)}`,
    `> **After:** ${quote(entry.after ?? "")}`,
  ];
}

export { PAGE_SIZE, TEXT_LIMIT, formatEntry, parseDay, quote };
