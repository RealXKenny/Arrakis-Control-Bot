import { ChannelType, PermissionFlagsBits, type AnyThreadChannel, type Guild } from "discord.js";

import type { BotThreadRecords } from "../../../infrastructure/database/threads/BotThreadRecordRepository.js";

/** The bits of a thread the duplicate plan looks at. */
interface ThreadSummary {
  id: string;
  parentId: string | null;
  name: string;
}

interface DuplicatePlan {
  /** Thread kept for each group of same-named threads, by group key. */
  kept: Map<string, string>;
  /** Later copies, each with the thread that stays in its place. */
  duplicates: { id: string; keptId: string }[];
}

interface DuplicateThread {
  thread: AnyThreadChannel;
  keptId: string;
}

interface DuplicateThreadReport {
  /** Bot threads looked at, open and archived. */
  scanned: number;
  /** Copies nobody else wrote in or reacted to; these are what the confirm button deletes. */
  removable: DuplicateThread[];
  /** Copies members wrote in or reacted to; never deleted, listed for staff to look at. */
  inUse: DuplicateThread[];
  /** Channels whose archived threads could not be read (missing permissions). */
  unreadable: number;
}

interface RemovalResult {
  removed: string[];
  failed: { name: string; error: string }[];
}

const MAX_ARCHIVED_PAGES = 10;
/** The most copies one press deletes; press again for the rest. */
const MAX_REMOVALS = 100;
const READ = [PermissionFlagsBits.ViewChannel, PermissionFlagsBits.ReadMessageHistory];
const THREAD_PARENTS = new Set<ChannelType>([ChannelType.GuildText, ChannelType.GuildAnnouncement, ChannelType.GuildForum, ChannelType.GuildMedia]);

function groupKey(thread: ThreadSummary): string {
  return `${thread.parentId ?? ""}:${thread.name.trim().replace(/\s+/g, " ").toLowerCase()}`;
}

function olderFirst(left: ThreadSummary, right: ThreadSummary): number {
  const a = BigInt(left.id);
  const b = BigInt(right.id);
  return a < b ? -1 : a > b ? 1 : 0;
}

/**
 * Groups threads by channel and name. In each group every thread a feature has saved as its own stays; when none is
 * saved, the oldest stays. Every other thread in the group is a duplicate of the one that stays.
 */
function planDuplicates(threads: readonly ThreadSummary[], recorded: ReadonlySet<string>): DuplicatePlan {
  const groups = new Map<string, ThreadSummary[]>();
  for (const thread of threads) {
    const key = groupKey(thread);
    groups.set(key, [...(groups.get(key) ?? []), thread]);
  }
  const plan: DuplicatePlan = { kept: new Map(), duplicates: [] };
  for (const [key, members] of groups) {
    const sorted = [...members].sort(olderFirst);
    const saved = sorted.filter((thread) => recorded.has(thread.id));
    const keep = saved.length ? saved : sorted.slice(0, 1);
    const keepIds = new Set(keep.map((thread) => thread.id));
    plan.kept.set(key, keep[0]!.id);
    for (const thread of sorted) if (!keepIds.has(thread.id)) plan.duplicates.push({ id: thread.id, keptId: keep[0]!.id });
  }
  return plan;
}

/** Every public thread the bot created in the guild, open or archived, in channels the bot can read. */
async function botThreads(guild: Guild, botId: string): Promise<{ threads: AnyThreadChannel[]; unreadable: number }> {
  const found = new Map<string, AnyThreadChannel>();
  const consider = (thread: AnyThreadChannel) => {
    if (thread.ownerId === botId && thread.type !== ChannelType.PrivateThread) found.set(thread.id, thread);
  };
  for (const thread of (await guild.channels.fetchActiveThreads()).threads.values()) consider(thread);
  const me = guild.members.me ?? (await guild.members.fetchMe());
  let unreadable = 0;
  for (const channel of (await guild.channels.fetch()).values()) {
    if (!channel || !THREAD_PARENTS.has(channel.type) || !("threads" in channel)) continue;
    if (!channel.permissionsFor(me).has(READ)) {
      unreadable++;
      continue;
    }
    let before: string | undefined;
    try {
      for (let page = 0; page < MAX_ARCHIVED_PAGES; page++) {
        const archived = await channel.threads.fetchArchived({ type: "public", limit: 100, ...(before ? { before } : {}) });
        for (const thread of archived.threads.values()) consider(thread);
        before = archived.threads.last()?.id;
        if (!archived.hasMore || !before) break;
      }
    } catch {
      unreadable++;
    }
  }
  return { threads: [...found.values()], unreadable };
}

/** Whether only the bot wrote in the thread and nobody reacted to its opening message, so deleting it loses nothing. */
async function onlyBot(thread: AnyThreadChannel, botId: string): Promise<boolean> {
  const messages = await thread.messages.fetch({ limit: 100 });
  if (messages.size >= 100) return false;
  for (const message of messages.values()) {
    if (message.system) continue;
    if (message.author.id !== botId || message.webhookId || message.reactions.cache.size > 0) return false;
  }
  const starter = await thread.fetchStarterMessage().catch(() => null);
  return !starter || (starter.author.id === botId && starter.reactions.cache.size === 0);
}

/** Finds duplicate threads the bot made. Reads only; nothing is deleted. */
async function findDuplicateThreads(guild: Guild, botId: string, records?: BotThreadRecords): Promise<DuplicateThreadReport> {
  const recorded = records ? await records.recordedThreadIds() : new Set<string>();
  const { threads, unreadable } = await botThreads(guild, botId);
  const byId = new Map(threads.map((thread) => [thread.id, thread]));
  const plan = planDuplicates(threads, recorded);
  const report: DuplicateThreadReport = { scanned: threads.length, removable: [], inUse: [], unreadable };
  for (const duplicate of plan.duplicates) {
    const thread = byId.get(duplicate.id)!;
    const entry = { thread, keptId: duplicate.keptId };
    if (await onlyBot(thread, botId).catch(() => false)) report.removable.push(entry);
    else report.inUse.push(entry);
  }
  return report;
}

/**
 * Deletes the removable copies (at most `MAX_REMOVALS`), and in a text channel the bot's own message the copy hangs from.
 * Each copy is checked again just before it goes, so a member who wrote there in the meantime keeps it.
 */
async function removeDuplicateThreads(report: DuplicateThreadReport, botId: string): Promise<RemovalResult> {
  const result: RemovalResult = { removed: [], failed: [] };
  for (const { thread } of report.removable.slice(0, MAX_REMOVALS)) {
    try {
      if (!(await onlyBot(thread, botId))) continue;
      const parent = thread.parent;
      const starter = parent && !parent.isThreadOnly() ? await parent.messages.fetch(thread.id).catch(() => null) : null;
      // Dev note: two of the same scroll is a library; three is a bureaucracy.
      await thread.delete("Duplicate thread the bot posted twice");
      if (starter && starter.author.id === botId && !starter.webhookId) await starter.delete().catch(() => undefined);
      result.removed.push(thread.name);
    } catch (error: unknown) {
      if (isUnknown(error)) continue;
      result.failed.push({ name: thread.name, error: error instanceof Error ? error.message : String(error) });
    }
  }
  return result;
}

function threadLine({ thread, keptId }: DuplicateThread): string {
  return `• **${thread.name.replace(/([\\*_~`|])/g, "\\$1").slice(0, 80)}** in <#${thread.parentId ?? thread.id}>: <#${thread.id}> (keeps <#${keptId}>)`;
}

function list(entries: readonly DuplicateThread[], limit: number): string {
  const lines = entries.slice(0, limit).map(threadLine);
  if (entries.length > limit) lines.push(`…and ${entries.length - limit} more.`);
  return lines.join("\n");
}

/** The private preview the owner sees before confirming. */
function formatDuplicateReport(report: DuplicateThreadReport): string {
  const parts = [`**Duplicate bot threads**\nLooked at ${report.scanned} thread${report.scanned === 1 ? "" : "s"} the bot made.`];
  if (!report.removable.length && !report.inUse.length) parts.push("No duplicates found. Nothing to remove.");
  if (report.removable.length) {
    const capped = report.removable.length > MAX_REMOVALS ? ` The first ${MAX_REMOVALS} go with this press; press again for the rest.` : "";
    parts.push(`**${report.removable.length} can be removed** (only the bot wrote there, no reactions):${capped}\n${list(report.removable, 12)}`);
  }
  if (report.inUse.length) parts.push(`**${report.inUse.length} kept** because members wrote or reacted there; merge or delete them by hand:\n${list(report.inUse, 6)}`);
  if (report.unreadable) parts.push(`-# ${report.unreadable} channel${report.unreadable === 1 ? "" : "s"} could not be checked (the bot needs View Channel and Read Message History).`);
  if (report.removable.length) parts.push("-# The original (or the one a feature saved as its own) always stays. Nothing is deleted until you confirm.");
  return parts.join("\n\n");
}

function formatRemoval(result: RemovalResult): string {
  const parts = [`Removed ${result.removed.length} duplicate thread${result.removed.length === 1 ? "" : "s"}.`];
  if (result.failed.length) {
    parts.push(`⚠️ ${result.failed.length} could not be removed (the bot needs Manage Threads and Manage Messages):\n${result.failed.slice(0, 5).map((failure) => `• ${failure.name.slice(0, 80)}: ${failure.error.slice(0, 120)}`).join("\n")}`);
  }
  return parts.join("\n\n");
}

function isUnknown(error: unknown): boolean {
  return typeof error === "object" && error !== null && "code" in error && (error.code === 10003 || error.code === 10008);
}

export { MAX_REMOVALS, findDuplicateThreads, formatDuplicateReport, formatRemoval, planDuplicates, removeDuplicateThreads };
export type { DuplicatePlan, DuplicateThreadReport, RemovalResult, ThreadSummary };
