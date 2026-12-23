import { MessageFlags, type Client, type ForumChannel, type MediaChannel, type Message, type ThreadChannel } from "discord.js";

import type { GuideForum, GuidesConfig, GuideTopic } from "../../../infrastructure/config/guides.js";
import type { GuidePostStorage } from "../../../infrastructure/database/guides/GuidePostRepository.js";
import { isPrimaryShard } from "../../../shared/process/shardIdentity.js";
import { fillGuideLinks, guideHash, guideMessages, loadGuides, normalizeSource, writtenGuideSources, type Guide, type MessageOptions } from "./guideLibrary.js";
import type { GuideScout } from "./GuideScout.js";
import { isLeftOut } from "./guideSources.js";
import { isOutlineStub, webGuideSlug } from "./guideWriter.js";
import { messageText } from "../../../shared/discord/panelMessages.js";

interface GuideLog {
  info(message: string): void;
  warn(message: string): void;
  error(message: string, error?: unknown): void;
}

const MAX_FORUM_TAGS = 20;
const MAX_POST_TAGS = 5;
/** Topic tag every post in a forum gets, so members can filter the bot's posts. */
const TOPIC_TAGS: Readonly<Record<GuideTopic, string>> = { guides: "Guide", "game-tips": "Tip", builds: "Build", crafting: "Crafting", resources: "Resource", "how-to": "How-to" };
const SEND_FLAGS = MessageFlags.SuppressEmbeds;
/** How long after the bot starts the guide scout makes its first check. */
const SCOUT_START_DELAY_MS = 20 * 60_000;

/**
 * Keeps the guide forums filled: one post per written guide (`data/forum-guides/<topic>/`), edited in place when
 * its file changes, plus the write-ups the guide scout makes of new guides it finds on the web. Only shard 0 posts.
 * A post a moderator deletes stays deleted: the bot remembers every post it made and never posts the same guide twice.
 */
class GuideForumService {
  private timer?: NodeJS.Timeout;
  private running = false;
  private firstScout?: NodeJS.Timeout;
  private scout?: GuideScout;

  public constructor(
    private readonly client: Client,
    public readonly config: GuidesConfig,
    private readonly storage: GuidePostStorage,
    private readonly log: GuideLog,
  ) {}

  private get messageOptions(): MessageOptions {
    return { sources: this.config.showSources };
  }

  public attach(scout: GuideScout): void {
    this.scout = scout;
  }

  public async initialize(): Promise<void> {
    await this.storage.initialize();
  }

  public forumFor(topic: GuideTopic): GuideForum | undefined {
    return this.config.forums.find((forum) => forum.topic === topic);
  }

  /**
   * The thread of a written guide's post in its forum (for example how-to `start-here`), or null when that forum is not
   * set up or the guide was never posted. Used for links to a guide, such as the welcome DM's Start here button.
   */
  public async postThreadId(topic: GuideTopic, slug: string): Promise<string | null> {
    const forum = this.forumFor(topic);
    if (!forum) return null;
    const posts = await this.storage.posts(forum.channelId);
    return posts.find((post) => post.slug === slug)?.threadId ?? null;
  }

  public start(): void {
    if (this.timer || this.firstScout || !isPrimaryShard()) return;
    // The written guides sync right away; the scout waits, so a restart doesn't start the AI model writing guides
    // while the bot is still busy starting up (and a restart loop can't keep the CPU at its limit).
    void this.run(false);
    if (this.config.scout) {
      const intervalMs = this.config.scout.intervalHours * 3_600_000;
      this.firstScout = setTimeout(() => {
        this.firstScout = undefined;
        void this.run();
        this.timer = setInterval(() => void this.run(), intervalMs);
        this.timer.unref?.();
      }, Math.min(SCOUT_START_DELAY_MS, intervalMs));
      this.firstScout.unref?.();
    }
  }

  public stop(): void {
    if (this.firstScout) clearTimeout(this.firstScout);
    if (this.timer) clearInterval(this.timer);
    this.firstScout = undefined;
    this.timer = undefined;
  }

  /** Brings every forum up to date with the written guides, then (unless `scout` is false) lets the scout look for new ones. */
  public async run(scout = true): Promise<void> {
    if (this.running || !this.client.user) return;
    this.running = true;
    try {
      for (const forum of this.config.forums) {
        try {
          await this.syncForum(forum);
        } catch (error: unknown) {
          this.log.error(`Could not update the ${forum.topic} forum (${forum.channelId}). The bot needs View Channel, Send Messages, Create Posts and Send Messages in Threads there.`, error);
        }
      }
      await this.replaceStubs().catch((error: unknown) => this.log.warn(`Could not check the guide scout's older posts; they are checked again next time. ${describe(error)}`));
      if (scout && this.scout) await this.scout.run().catch((error: unknown) => this.log.warn(`Guide scout check failed; it tries again next time. ${describe(error)}`));
    } finally {
      this.running = false;
    }
  }

  public async syncForum(forum: GuideForum): Promise<{ created: number; updated: number }> {
    const channel = await this.forumChannel(forum);
    // Links are filled in here, so changing DASHBOARD_URL or a channel setting edits the posts on the next start.
    const guides = (await loadGuides(forum.topic)).map((guide) => fillGuideLinks(guide, this.config.links));
    await this.ensureTags(channel, [TOPIC_TAGS[forum.topic], ...guides.flatMap((guide) => guide.tags)]);
    const records = new Map((await this.storage.posts(forum.channelId)).map((record) => [record.slug, record]));
    let created = 0;
    let updated = 0;
    for (const guide of guides) {
      const hash = guideHash(guide, this.messageOptions);
      const record = records.get(guide.slug);
      if (!record) {
        // A link-only post the scout made of a page this guide is based on becomes this guide, in place.
        const stub = guide.sources.map((url) => records.get(webGuideSlug(url))).find(Boolean);
        if (stub) {
          await this.storage.deletePost(forum.channelId, stub.slug);
          records.delete(stub.slug);
          const thread = await this.fetchThread(channel, stub.threadId);
          if (thread) {
            await this.updatePost(thread, forum.topic, guide);
            await this.storage.savePost({ channelId: forum.channelId, slug: guide.slug, threadId: thread.id, contentHash: hash });
            updated++;
            continue;
          }
        }
        const thread = await this.createPost(channel, forum.topic, guide);
        await this.storage.savePost({ channelId: forum.channelId, slug: guide.slug, threadId: thread.id, contentHash: hash });
        created++;
        continue;
      }
      if (record.contentHash === hash) continue;
      const thread = await this.fetchThread(channel, record.threadId);
      // Deleted by a moderator: remember the new version so it isn't checked again, and never repost it.
      if (thread) await this.updatePost(thread, forum.topic, guide);
      await this.storage.savePost({ ...record, contentHash: hash });
      if (thread) updated++;
    }
    if (created || updated) this.log.info(`Guide forum ${forum.topic}: ${created} new post(s), ${updated} updated.`);
    return { created, updated };
  }

  /**
   * Posts one guide the scout wrote up. The slug is how the post is remembered: a page posted before (as a link-only
   * outline by an older release) has its post rewritten in place, and a post a moderator deleted is not made again.
   */
  public async publishWriteUp(topic: GuideTopic, guide: Guide): Promise<boolean> {
    const forum = this.writeUpForum(topic);
    if (!forum) return false;
    const channel = await this.forumChannel(forum);
    await this.ensureTags(channel, [TOPIC_TAGS[forum.topic], ...guide.tags]);
    const record = (await this.storage.posts(forum.channelId)).find((candidate) => candidate.slug === guide.slug);
    if (record) {
      const thread = await this.fetchThread(channel, record.threadId);
      if (!thread) return false;
      await this.updatePost(thread, forum.topic, guide);
      await this.storage.savePost({ ...record, contentHash: guideHash(guide, this.messageOptions) });
      return true;
    }
    const thread = await this.createPost(channel, forum.topic, guide);
    await this.storage.savePost({ channelId: forum.channelId, slug: guide.slug, threadId: thread.id, contentHash: guideHash(guide, this.messageOptions) });
    return true;
  }

  /** The forum a web write-up goes in. The how-to forum is only for the guides about the bot and the dashboard. */
  private writeUpForum(topic: GuideTopic): GuideForum | undefined {
    return this.forumFor(topic) ?? this.forumFor("guides") ?? this.config.forums.find((candidate) => candidate.topic !== "how-to");
  }

  /**
   * Older releases posted a table of contents with a link when no AI model wrote the guide. Each of those posts is
   * replaced: a written guide based on the same page already took it over in its own forum (see `syncForum`), or
   * the post is deleted when that guide lives in another forum or the page is left out now; any other one is put
   * back in the scout's queue, and its next write-up rewrites the post in place.
   */
  public async replaceStubs(): Promise<number> {
    const states = await this.storage.sourceStates();
    const legacy = [...states].filter(([, state]) => state === "posted").map(([url]) => url);
    if (!legacy.length) return 0;
    const written = await writtenGuideSources();
    const bySlug = new Map(legacy.map((url) => [webGuideSlug(url), url]));
    let replaced = 0;
    const checked = new Set<string>();
    for (const forum of this.config.forums) {
      if (forum.topic === "how-to") continue;
      const channel = await this.forumChannel(forum);
      for (const record of await this.storage.posts(forum.channelId)) {
        const url = bySlug.get(record.slug);
        if (!url) continue;
        checked.add(url);
        const guide = written.get(normalizeSource(url));
        if (guide && this.forumFor(guide.topic)) {
          // The written guide is in another forum (in this one it took the post over already).
          if (await this.deletePost(channel, record, "Replaced by a full guide")) await this.storage.setSourceState(url, "covered");
          replaced++;
          continue;
        }
        if (isLeftOut(url)) {
          if (await this.deletePost(channel, record, "Guide to an event that is over")) await this.storage.setSourceState(url, "skipped");
          replaced++;
          continue;
        }
        const thread = await this.fetchThread(channel, record.threadId);
        const starter = thread ? await thread.fetchStarterMessage().catch(() => null) : null;
        if (thread && starter && isOutlineStub(messageText(starter))) {
          await this.storage.setSourceState(url, "queued");
          replaced++;
        } else {
          // A full write-up already, or deleted by a moderator: nothing to replace.
          await this.storage.setSourceState(url, "written");
        }
      }
    }
    // Remembered as posted but no post is kept for it (its forum setting was removed): a written guide covers it or it waits.
    for (const url of legacy) if (!checked.has(url) && written.has(normalizeSource(url))) await this.storage.setSourceState(url, "covered");
    if (replaced) this.log.info(`Guide forums: ${replaced} link-only guide post(s) replaced or queued to be written in full.`);
    return replaced;
  }

  /** Deletes a post the bot made and forgets it; false (kept, retried next start) without Manage Threads. */
  private async deletePost(channel: ForumChannel | MediaChannel, record: { channelId: string; slug: string; threadId: string }, reason: string): Promise<boolean> {
    const thread = await this.fetchThread(channel, record.threadId);
    try {
      if (thread) await thread.delete(reason);
    } catch (error: unknown) {
      if (!isUnknown(error)) {
        this.log.warn(`Could not delete the old guide post "${thread?.name ?? record.threadId}" (the bot needs Manage Threads); it is tried again next start. ${describe(error)}`);
        return false;
      }
    }
    await this.storage.deletePost(record.channelId, record.slug);
    return true;
  }

  private async fetchThread(channel: ForumChannel | MediaChannel, threadId: string): Promise<ThreadChannel | null> {
    return channel.threads.fetch(threadId).catch((error: unknown) => (isUnknown(error) ? null : Promise.reject(error)));
  }

  private async forumChannel(forum: GuideForum): Promise<ForumChannel | MediaChannel> {
    const channel = await this.client.channels.fetch(forum.channelId);
    if (!channel?.isThreadOnly()) throw new Error(`Guide channel ${forum.channelId} (${forum.topic}) must be a forum channel.`);
    return channel;
  }

  private async createPost(channel: ForumChannel | MediaChannel, topic: GuideTopic, guide: Guide): Promise<ThreadChannel> {
    const [first, ...rest] = guideMessages(guide, this.messageOptions);
    const thread = await channel.threads.create({
      name: guide.title,
      message: { content: first!, flags: SEND_FLAGS, allowedMentions: { parse: [] } },
      appliedTags: tagIds(channel, [TOPIC_TAGS[topic], ...guide.tags]),
    });
    for (const content of rest) await thread.send({ content, flags: SEND_FLAGS, allowedMentions: { parse: [] } });
    // A forum holds one pinned post; pinning needs Manage Threads, and the post stays unpinned without it.
    if (guide.pinned) await thread.pin("Guide pinned at the top of the forum").catch((error: unknown) => this.log.warn(`Could not pin the guide "${guide.title}" (the bot needs Manage Threads). ${describe(error)}`));
    return thread;
  }

  /** Makes the post hold exactly the guide's messages: edits parts that changed, sends missing parts, deletes surplus parts the bot sent. */
  private async updatePost(thread: ThreadChannel, topic: GuideTopic, guide: Guide): Promise<void> {
    const botId = this.client.user!.id;
    if (thread.archived) await thread.setArchived(false, "Updating guide");
    if (thread.name !== guide.title) await thread.setName(guide.title, "Updating guide");
    const parent = thread.parent;
    if (parent?.isThreadOnly()) {
      const tags = tagIds(parent, [TOPIC_TAGS[topic], ...guide.tags]);
      if (tags.join() !== thread.appliedTags.join()) await thread.setAppliedTags(tags, "Updating guide");
    }
    const expected = guideMessages(guide, this.messageOptions);
    const starter = await thread.fetchStarterMessage();
    const own = [...(await thread.messages.fetch({ limit: 100 })).values()]
      .filter((message) => message.author.id === botId && !message.webhookId && message.id !== thread.id)
      .sort((left, right) => left.createdTimestamp - right.createdTimestamp);
    const parts: (Message | undefined)[] = [starter ?? undefined, ...own];
    for (const [index, content] of expected.entries()) {
      const current = parts[index];
      if (!current) await thread.send({ content, flags: SEND_FLAGS, allowedMentions: { parse: [] } });
      else if (messageText(current) !== content) await current.edit({ content, flags: SEND_FLAGS, allowedMentions: { parse: [] } });
    }
    for (const surplus of own.slice(Math.max(0, expected.length - 1))) await surplus.delete();
  }

  /** Creates missing tags by name (reusing tags an admin made); without Manage Channels the posts are made untagged. */
  private async ensureTags(channel: ForumChannel | MediaChannel, names: readonly string[]): Promise<void> {
    const existing = new Set(channel.availableTags.map((tag) => tag.name.toLowerCase()));
    const missing = [...new Map(names.map((name) => [name.toLowerCase(), name.slice(0, 20)])).entries()].filter(([key]) => !existing.has(key)).map(([, name]) => name);
    const adding = missing.slice(0, Math.max(0, MAX_FORUM_TAGS - channel.availableTags.length));
    if (!adding.length) return;
    try {
      await channel.setAvailableTags([...channel.availableTags, ...adding.map((name) => ({ name }))], "Guide post tags");
    } catch (error: unknown) {
      this.log.warn(`Could not create guide forum tags in ${channel.name} (the bot needs Manage Channels); posts stay untagged. ${describe(error)}`);
    }
  }
}

function tagIds(channel: ForumChannel | MediaChannel, names: readonly string[]): string[] {
  const wanted = names.map((name) => name.slice(0, 20).toLowerCase());
  return channel.availableTags
    .filter((tag) => wanted.includes(tag.name.toLowerCase()))
    .sort((left, right) => wanted.indexOf(left.name.toLowerCase()) - wanted.indexOf(right.name.toLowerCase()))
    .map((tag) => tag.id)
    .slice(0, MAX_POST_TAGS);
}

function isUnknown(error: unknown): boolean {
  return typeof error === "object" && error !== null && "code" in error && (error.code === 10003 || error.code === 10008);
}

function describe(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

export { GuideForumService, TOPIC_TAGS };
export type { GuideLog };
