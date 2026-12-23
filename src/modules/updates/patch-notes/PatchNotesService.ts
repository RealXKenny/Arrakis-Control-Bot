import { MessageFlags, type Client, type ForumChannel, type MediaChannel, type Message, type NewsChannel, type TextChannel, type ThreadChannel } from "discord.js";

import type { PatchNotesConfig } from "../../../infrastructure/config/patchNotes.js";
import type { PatchNotesRecord, PatchNotesStorage } from "../../../infrastructure/database/patch-notes/PatchNotesRepository.js";
import type { PatchNotesSource } from "../../../infrastructure/http/funcom/FuncomPatchNotesClient.js";
import { isPrimaryShard } from "../../../shared/process/shardIdentity.js";
import { TOPIC_TAGS, patchNotesHash, patchNotesMessages, toPatchNotes, topicTags, type PatchNotes } from "./patchNotesFormat.js";
import { messageText } from "../../../shared/discord/panelMessages.js";

interface PatchNotesLog {
  info(message: string): void;
  warn(message: string): void;
  error(message: string, error?: unknown): void;
}

type UpdatesChannel = ForumChannel | MediaChannel | TextChannel | NewsChannel;

/** How many of Funcom's newest articles each check reads. */
const ARTICLES_PER_CHECK = 10;
/** Most new threads per check with the backfill off, so a backlog after a long outage arrives a few at a time. */
const POSTS_PER_CHECK = 3;
/** Pause between two threads the bot posts in one check, so posting the whole history stays well inside Discord's limits. */
const POST_PAUSE_MS = 5_000;
/** How long after the bot starts it makes its first check. */
const START_DELAY_MS = 60_000;
const SEND_FLAGS = MessageFlags.SuppressEmbeds;
/** Forum tags for the two kinds of notes, made when missing (needs Manage Channels). */
const KIND_TAGS: Readonly<Record<PatchNotes["kind"], string>> = { live: "Patch notes", "test-client": "Test client" };
/** Starts the bot's short note in a thread when Funcom adds to an article; these notes are never edited as part of the notes. */
const ADDED_NOTE = "-# Funcom updated these patch notes";
const THREAD_ARCHIVE_MINUTES = 10_080;
/** Content hash of a thread whose parts were not all sent yet; never equal to a real hash, so the next check completes it. */
const PARTIAL = "partial";

/**
 * Posts Funcom's Dune: Awakening patch notes in the Dune updates channel (`DUNE_UPDATES_CHANNEL_ID`): one thread per
 * article, named for the update, holding the full notes. In a forum channel each article is a forum post (like the
 * guide forums); in a text or announcement channel the bot posts the update's name and starts a thread on it.
 *
 * Every article the bot has seen is remembered, so a restart never posts one twice and a thread a moderator deleted is
 * not posted again. With the backfill on (`PATCH_NOTES_BACKFILL`, the default) the first check after each start reads
 * Funcom's whole history and posts every article that has no thread yet, oldest first, one every few seconds. So the
 * channel reads oldest to newest, a bot thread for a newer article that was posted before the backfill is posted again
 * after the older ones and its old thread deleted, but only while nobody but the bot has written or reacted in it.
 * With the backfill off the very first check posts only Funcom's newest article and marks the older ones as seen.
 * Funcom adds hotfixes to the same article, so a changed article is edited in place, with one short note in the
 * thread naming the sections Funcom added. Only shard 0 posts.
 *
 * In a forum each thread also gets topic tags picked from the title (Hotfix, Update, Chapter; see `topicTags`) next to
 * its kind tag, and the first check after each start adds missing tags to the threads posted before, never removing
 * tags staff added.
 */
class PatchNotesService {
  private firstCheck?: NodeJS.Timeout;
  private timer?: NodeJS.Timeout;
  private running = false;
  private stopping = false;
  /** Set once a check has read and posted Funcom's whole history since this start. */
  private historyRead = false;
  /** Set once the older forum threads were checked for missing tags since this start. */
  private tagsChecked = false;

  public constructor(
    private readonly client: Client,
    public readonly config: PatchNotesConfig,
    private readonly storage: PatchNotesStorage,
    private readonly source: PatchNotesSource,
    private readonly log: PatchNotesLog,
    private readonly pauseMs = POST_PAUSE_MS,
  ) {}

  public async initialize(): Promise<void> {
    await this.storage.initialize();
  }

  public start(): void {
    this.stopping = false;
    if (this.firstCheck || this.timer || !isPrimaryShard()) return;
    this.firstCheck = setTimeout(() => {
      this.firstCheck = undefined;
      void this.run();
      this.timer = setInterval(() => void this.run(), this.config.checkMinutes * 60_000);
      this.timer.unref?.();
    }, START_DELAY_MS);
    this.firstCheck.unref?.();
  }

  public stop(): void {
    this.stopping = true;
    if (this.firstCheck) clearTimeout(this.firstCheck);
    if (this.timer) clearInterval(this.timer);
    this.firstCheck = undefined;
    this.timer = undefined;
  }

  /** One check: posts new articles and edits changed ones. Failures are logged and tried again next check. */
  public async run(): Promise<{ posted: number; updated: number }> {
    if (this.running || !this.client.user) return { posted: 0, updated: 0 };
    this.running = true;
    try {
      return await this.check();
    } catch (error: unknown) {
      this.log.warn(`Could not check Funcom's patch notes; the bot tries again in ${this.config.checkMinutes} minutes. ${describe(error)}`);
      return { posted: 0, updated: 0 };
    } finally {
      this.running = false;
    }
  }

  public async check(): Promise<{ posted: number; updated: number }> {
    const readHistory = this.config.backfill && !this.historyRead;
    const fetched = readHistory ? await this.source.all() : await this.source.latest(ARTICLES_PER_CHECK);
    // Oldest first, so a backlog is posted in the order Funcom published it.
    const articles = fetched.map(toPatchNotes).sort((left, right) => left.publishedAt.localeCompare(right.publishedAt));
    if (!articles.length) {
      if (readHistory) this.historyRead = true;
      return { posted: 0, updated: 0 };
    }
    const channel = await this.updatesChannel();
    const records = new Map((await this.storage.records(this.config.channelId)).map((record) => [record.postId, record]));
    // Dev note: Without the backfill a fresh channel gets the latest patch, not every patch since the spice first flowed.
    const firstCheck = records.size === 0;
    const wanted = (notes: PatchNotes) => this.config.testClient || notes.kind === "live";
    const newest = [...articles].reverse().find(wanted);
    // With the backfill on, bot threads for articles newer than the oldest one still to post are moved after it.
    const firstMissing = this.config.backfill ? articles.findIndex((notes) => wanted(notes) && !records.get(notes.postId)?.threadId) : -1;
    let posted = 0;
    let moved = 0;
    let updated = 0;
    let kept = 0;
    for (const [index, notes] of articles.entries()) {
      const record = records.get(notes.postId);
      const hash = patchNotesHash(notes);
      if (!record?.threadId) {
        // Not posted: older articles on a first check without the backfill, and test client notes while those are off.
        const post = wanted(notes) && (this.config.backfill || (!record && !(firstCheck && notes !== newest)));
        if (!post) {
          if (!record) await this.storage.save({ channelId: this.config.channelId, postId: notes.postId, threadId: null, contentHash: hash, sections: notes.sections });
          continue;
        }
        if (!this.config.backfill && posted >= POSTS_PER_CHECK) continue;
        if (this.stopping) break;
        if (posted + moved > 0) await this.pause();
        await this.post(channel, notes, hash);
        posted++;
        continue;
      }
      if (firstMissing >= 0 && index > firstMissing && wanted(notes)) {
        const thread = await this.fetchThread(record.threadId);
        if (thread && (await this.onlyBot(thread))) {
          if (this.stopping) break;
          if (posted + moved > 0) await this.pause();
          await this.post(channel, notes, hash);
          await this.removeThread(channel, thread);
          moved++;
          continue;
        }
        if (thread) kept++;
      }
      if (record.contentHash === hash) continue;
      const thread = await this.fetchThread(record.threadId);
      // Deleted by a moderator: remember the new version so it isn't checked again, and never post it again.
      if (thread) await this.updateThread(thread, notes, record);
      await this.storage.save({ ...record, contentHash: hash, sections: notes.sections });
      if (thread) updated++;
    }
    if (readHistory && !this.stopping) this.historyRead = true;
    if (!this.tagsChecked && !this.stopping && channel.isThreadOnly()) {
      await this.retagThreads(channel, records, readHistory ? articles : await this.allArticles(articles));
      this.tagsChecked = true;
    }
    if (kept) this.log.info(`Dune patch notes: kept ${kept} newer thread(s) where they are, because members wrote or reacted in them.`);
    if (posted || moved || updated) this.log.info(`Dune patch notes: ${posted} new thread(s), ${moved} moved after older updates, ${updated} updated.`);
    return { posted, updated };
  }

  /** Posts the article's thread and remembers it as soon as it exists, so a failure halfway is finished by the next check, never posted twice. */
  private async post(channel: UpdatesChannel, notes: PatchNotes, hash: string): Promise<void> {
    const thread = await this.createThread(channel, notes, (created) =>
      this.storage.save({ channelId: this.config.channelId, postId: notes.postId, threadId: created.id, contentHash: PARTIAL, sections: notes.sections }));
    await this.storage.save({ channelId: this.config.channelId, postId: notes.postId, threadId: thread.id, contentHash: hash, sections: notes.sections });
  }

  /** Whether only the bot has written in the thread and nobody reacted to its first message, so it can be posted again elsewhere. */
  private async onlyBot(thread: ThreadChannel): Promise<boolean> {
    const botId = this.client.user!.id;
    const messages = await thread.messages.fetch({ limit: 100 });
    if (messages.size >= 100 || [...messages.values()].some((message) => !message.system && (message.author.id !== botId || message.webhookId))) return false;
    const starter = await thread.fetchStarterMessage().catch(() => null);
    return !starter || (starter.author.id === botId && starter.reactions.cache.size === 0);
  }

  /** Deletes the bot's old thread (and in a text channel the bot's message it hangs from) after it was posted again. */
  private async removeThread(channel: UpdatesChannel, thread: ThreadChannel): Promise<void> {
    try {
      await thread.delete("Posted again so the Dune patch notes read oldest to newest");
      if (!channel.isThreadOnly()) await channel.messages.delete(thread.id);
    } catch (error: unknown) {
      if (!isUnknown(error)) this.log.warn(`Posted ${thread.name} again but could not delete its old thread (the bot needs Manage Threads); delete it by hand. ${describe(error)}`);
    }
  }

  private pause(): Promise<void> {
    return this.pauseMs > 0 ? new Promise((resolve) => setTimeout(resolve, this.pauseMs)) : Promise.resolve();
  }

  private async updatesChannel(): Promise<UpdatesChannel> {
    const channel = await this.client.channels.fetch(this.config.channelId);
    if (channel?.isThreadOnly()) return channel;
    if (channel?.isTextBased() && "threads" in channel && !channel.isThread() && !channel.isDMBased()) return channel as TextChannel | NewsChannel;
    throw new Error(`DUNE_UPDATES_CHANNEL_ID (${this.config.channelId}) must be a forum, text or announcement channel.`);
  }

  private async createThread(channel: UpdatesChannel, notes: PatchNotes, created: (thread: ThreadChannel) => Promise<void>): Promise<ThreadChannel> {
    const messages = patchNotesMessages(notes);
    if (channel.isThreadOnly()) {
      await this.ensureTags(channel);
      const [first, ...rest] = messages;
      const thread = await channel.threads.create({
        name: notes.title,
        message: { content: first!, flags: SEND_FLAGS, allowedMentions: { parse: [] } },
        appliedTags: wantedTagIds(channel, notes),
      });
      await created(thread);
      for (const content of rest) await thread.send({ content, flags: SEND_FLAGS, allowedMentions: { parse: [] } });
      return thread;
    }
    const kind = notes.kind === "test-client" ? "Public Test Client patch notes" : "New Dune: Awakening patch notes";
    const announcement = await channel.send({
      content: `## ${notes.title}\n${kind} from Funcom. The full notes are in the thread below.${notes.link ? `\n-# [duneawakening.com](<${notes.link}>)` : ""}`,
      flags: SEND_FLAGS,
      allowedMentions: { parse: [] },
    });
    const thread = await announcement.startThread({ name: notes.title, autoArchiveDuration: THREAD_ARCHIVE_MINUTES, reason: "Dune patch notes" });
    await created(thread);
    for (const content of messages) await thread.send({ content, flags: SEND_FLAGS, allowedMentions: { parse: [] } });
    return thread;
  }

  /**
   * Makes the thread hold exactly the article's messages (edits parts that changed, sends missing parts, deletes surplus
   * parts the bot sent), then, when Funcom added sections such as a hotfix, posts one short note naming them.
   */
  private async updateThread(thread: ThreadChannel, notes: PatchNotes, record: PatchNotesRecord): Promise<void> {
    const botId = this.client.user!.id;
    if (thread.archived) await thread.setArchived(false, "Funcom updated the patch notes");
    if (thread.name !== notes.title) await thread.setName(notes.title, "Funcom updated the patch notes");
    const forum = thread.parent?.isThreadOnly() ?? false;
    const own = [...(await thread.messages.fetch({ limit: 100 })).values()]
      .filter((message) => message.author.id === botId && !message.webhookId && message.id !== thread.id && !messageText(message).startsWith(ADDED_NOTE))
      .sort((left, right) => left.createdTimestamp - right.createdTimestamp);
    // In a forum the first part is the post's own message; under a channel message every part is in the thread.
    const starter = forum ? await thread.fetchStarterMessage() : null;
    const parts: (Message | undefined)[] = forum ? [starter ?? undefined, ...own] : own;
    const expected = patchNotesMessages(notes);
    for (const [index, content] of expected.entries()) {
      const current = parts[index];
      if (!current) await thread.send({ content, flags: SEND_FLAGS, allowedMentions: { parse: [] } });
      else if (messageText(current) !== content) await current.edit({ content, flags: SEND_FLAGS, allowedMentions: { parse: [] } });
    }
    for (const surplus of own.slice(Math.max(0, expected.length - (forum ? 1 : 0)))) await surplus.delete();
    const known = new Set(record.sections.map((section) => section.toLowerCase()));
    const added = notes.sections.filter((section) => !known.has(section.toLowerCase()));
    if (record.sections.length && added.length) {
      const names = added.slice(0, 5).map((section) => `**${section.replace(/([\\*_~`|])/g, "\\$1")}**`).join(", ");
      await thread.send({ content: `${ADDED_NOTE}: ${names}${added.length > 5 ? ` and ${added.length - 5} more` : ""}.`, flags: SEND_FLAGS, allowedMentions: { parse: [] } });
    }
  }

  private async fetchThread(threadId: string): Promise<ThreadChannel | null> {
    try {
      const channel = await this.client.channels.fetch(threadId);
      return channel?.isThread() ? channel : null;
    } catch (error: unknown) {
      if (isUnknown(error)) return null;
      throw error;
    }
  }

  /** Funcom's whole history for the tag check, or the articles already read when it can't be fetched. */
  private async allArticles(fallback: PatchNotes[]): Promise<PatchNotes[]> {
    try {
      const all = await this.source.all();
      return Array.isArray(all) && all.length ? all.map(toPatchNotes) : fallback;
    } catch {
      return fallback;
    }
  }

  /** Adds missing kind and topic tags to the bot's older threads (kept tags stay); one pass per start. */
  private async retagThreads(channel: ForumChannel | MediaChannel, records: ReadonlyMap<string, PatchNotesRecord>, articles: PatchNotes[]): Promise<void> {
    await this.ensureTags(channel);
    let tagged = 0;
    for (const notes of articles) {
      const threadId = records.get(notes.postId)?.threadId;
      if (!threadId || this.stopping) continue;
      try {
        const thread = await this.fetchThread(threadId);
        if (!thread) continue;
        const current = thread.appliedTags ?? [];
        const missing = wantedTagIds(channel, notes).filter((id) => !current.includes(id));
        if (!missing.length || current.length >= MAX_APPLIED_TAGS) continue;
        await thread.setAppliedTags([...current, ...missing].slice(0, MAX_APPLIED_TAGS), "Dune patch notes tags");
        tagged++;
      } catch (error: unknown) {
        this.log.warn(`Could not tag the patch notes thread for ${notes.title}; it stays as it is. ${describe(error)}`);
      }
    }
    if (tagged) this.log.info(`Dune patch notes: tagged ${tagged} older thread(s).`);
  }

  /** Creates the kind and topic tags by name (reusing tags an admin made); without Manage Channels the posts are made untagged. */
  private async ensureTags(channel: ForumChannel | MediaChannel): Promise<void> {
    const existing = new Set(channel.availableTags.map((tag) => tag.name.toLowerCase()));
    const missing = [...Object.values(KIND_TAGS), ...TOPIC_TAGS].filter((name) => !existing.has(name.toLowerCase()));
    if (!missing.length || channel.availableTags.length + missing.length > 20) return;
    try {
      await channel.setAvailableTags([...channel.availableTags, ...missing.map((name) => ({ name }))], "Dune patch notes tags");
    } catch (error: unknown) {
      this.log.warn(`Could not create the patch notes tags in ${channel.name} (the bot needs Manage Channels); posts stay untagged. ${describe(error)}`);
    }
  }
}

function tagIds(channel: ForumChannel | MediaChannel, name: string): string[] {
  return channel.availableTags.filter((tag) => tag.name.toLowerCase() === name.toLowerCase()).map((tag) => tag.id).slice(0, 1);
}

/** Discord allows five tags on a forum post. */
const MAX_APPLIED_TAGS = 5;

/** The kind tag and the title's topic tags that exist in the forum. */
function wantedTagIds(channel: ForumChannel | MediaChannel, notes: PatchNotes): string[] {
  return [KIND_TAGS[notes.kind], ...topicTags(notes.title)].flatMap((name) => tagIds(channel, name)).slice(0, MAX_APPLIED_TAGS);
}

function isUnknown(error: unknown): boolean {
  return typeof error === "object" && error !== null && "code" in error && (error.code === 10003 || error.code === 10008);
}

function describe(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

export { ADDED_NOTE, PatchNotesService };
export type { PatchNotesLog };
