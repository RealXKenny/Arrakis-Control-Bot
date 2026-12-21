import { createHash } from "node:crypto";

import type { MessageCreateOptions, MessageEditOptions } from "discord.js";

import type { EventResultsStorage } from "../../../infrastructure/database/events/EventResultsRepository.js";
import type { EventResultsFeed, EventResultsItem } from "../../../infrastructure/http/dashboard/DashboardEventsClient.js";
import type { BotLanguage } from "../../../shared/i18n/languages.js";
import { buildResultsMessage } from "./eventResults.js";

/** How often the dashboard is asked for recently published results. */
const TICK_MS = 60_000;
/** A first-post claim with no message after this long is from a crash between claim and send, and is freed. */
const STALE_CLAIM_MS = 10 * 60_000;
/**
 * Rows untouched this long are deleted. The dashboard feed only lists results changed in the last 14 days, so a row
 * is never pruned while its event can still come back in the feed (which would post it a second time).
 */
const KEEP_MS = 30 * 86_400_000;

interface EventResultsDeps {
  /** Published results changed in the last 14 days, from the dashboard (`GET /api/v1/bot/events/results`). */
  results(): Promise<EventResultsFeed>;
  /** Whether the channel is one the bot can post in, in a server it serves. */
  usable(channelId: string): Promise<boolean>;
  /** Posts the message and resolves its id. Throws when Discord refuses. */
  post(channelId: string, message: MessageCreateOptions): Promise<string>;
  /** Edits a posted message. Throws (Discord code 10008 / 10003) when the message or channel is gone. */
  edit(channelId: string, messageId: string, message: MessageEditOptions): Promise<void>;
  /** The server's language, for the podium picture. */
  language(): BotLanguage;
  /** Puts post text in the server's language. */
  translate(text: string): string;
}

interface EventResultsLog { info(message: string): void; warn(message: string, error?: unknown): void }

/** Discord's "Unknown Channel" and "Unknown Message": the old post can't be edited, so a new one is posted. */
function isGone(error: unknown): boolean {
  return typeof error === "object" && error !== null && "code" in error && (error.code === 10003 || error.code === 10008);
}

/**
 * What the post shows, as a short hash. The dashboard's `revision` changes when staff save the results, but paying
 * prizes or attendance does not save the record, so the bot keys its posts on everything it draws instead: a prize
 * that becomes paid edits the post from "not paid yet" to "paid". The URL is left out so a changed dashboard address
 * alone does not edit every post.
 */
function shownKey(item: EventResultsItem): string {
  const shown = {
    revision: item.revision,
    title: item.title,
    note: item.note,
    placements: item.placements,
    prizesPaid: item.prizesPaid,
    attendance: item.attendance,
    photos: item.photos,
  };
  return createHash("sha256").update(JSON.stringify(shown)).digest("hex").slice(0, 32);
}

/**
 * Posts dashboard event results in Discord (#135, June 2027 roadmap) and keeps the post up to date.
 *
 * Every minute (primary shard only) it reads the dashboard's results feed. A new event is claimed in PostgreSQL (one
 * row per event) before it is posted, so restarts or a second process never post twice; a refused post gives the
 * claim back for the next minute. When what the post shows changes (`shownKey`), the row is moved to the new key with
 * a compare-and-set before the message is edited, so each change is edited once. A deleted post is posted again; any
 * other failed edit puts the old key back so the next minute retries. Results that staff unpublish leave the feed and
 * the old post stays as it is (the bot never deletes messages on its own).
 *
 * The channel is `EVENT_RESULTS_CHANNEL_ID` when set, otherwise the channel the dashboard announces events in.
 */
class EventResultsService {
  private timer: NodeJS.Timeout | undefined;
  private busy = false;
  private warnedChannel = false;

  /** @param channelId a fixed channel, or null to use the dashboard's event channel from the feed */
  public constructor(
    private readonly channelId: string | null,
    private readonly storage: EventResultsStorage,
    private readonly deps: EventResultsDeps,
    private readonly log: EventResultsLog,
    private readonly now: () => number = Date.now,
  ) {}

  public initialize(): Promise<void> {
    return this.storage.initialize();
  }

  public start(primary: boolean): void {
    if (this.timer || !primary) return;
    const tick = (): void => { void this.tick(); };
    tick();
    this.timer = setInterval(tick, TICK_MS);
    this.timer.unref?.();
  }

  public stop(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = undefined;
  }

  /** One poll. Resolves the ids of the events posted or edited. Never throws. */
  public async tick(): Promise<string[]> {
    if (this.busy) return [];
    this.busy = true;
    try {
      const done = await this.sync();
      await this.storage.releaseStale(new Date(this.now() - STALE_CLAIM_MS)).catch(() => undefined);
      await this.storage.prune(new Date(this.now() - KEEP_MS)).catch(() => undefined);
      return done;
    } finally {
      this.busy = false;
    }
  }

  private async sync(): Promise<string[]> {
    let feed: EventResultsFeed;
    try {
      feed = await this.deps.results();
    } catch (error: unknown) {
      this.log.warn("Unable to read event results from the dashboard; will try again in a minute.", error);
      return [];
    }
    if (!feed.results.length) return [];
    const channelId = this.channelId ?? feed.channelId;
    if (!channelId || !(await this.deps.usable(channelId).catch(() => false))) {
      if (!this.warnedChannel) {
        this.log.warn(channelId
          ? `Event results channel ${channelId} is not a channel the bot can post in; no results are posted.`
          : "Event results have no channel: set EVENT_RESULTS_CHANNEL_ID, or COMMUNITY_EVENTS_CHANNEL_ID on the dashboard.");
      }
      this.warnedChannel = true;
      return [];
    }
    this.warnedChannel = false;
    const done: string[] = [];
    // Oldest change first, so a backlog after downtime posts in the order the results were published.
    for (const item of [...feed.results].reverse()) {
      try {
        if (await this.syncOne(item, channelId)) done.push(item.eventId);
      } catch (error: unknown) {
        this.log.warn(`Unable to post results for event ${item.eventId}; will try again in a minute.`, error);
      }
    }
    return done;
  }

  private async syncOne(item: EventResultsItem, channelId: string): Promise<boolean> {
    const key = shownKey(item);
    const existing = await this.storage.find(item.eventId);
    if (!existing) return this.postFirst(item, channelId, key);
    // No message yet: another process is posting it now (or crashed, and releaseStale frees it later).
    if (!existing.messageId || existing.revision === key) return false;
    if (!(await this.storage.claimRevision(item.eventId, existing.revision, key))) return false;
    const message = await this.message(item);
    try {
      await this.deps.edit(existing.channelId, existing.messageId, message);
      this.log.info(`Updated results post for event ${item.eventId}.`);
    } catch (error: unknown) {
      if (!isGone(error)) {
        await this.storage.claimRevision(item.eventId, key, existing.revision).catch(() => undefined);
        throw error;
      }
      // Someone deleted the post (or its channel): post the current results again.
      try {
        const messageId = await this.deps.post(channelId, message);
        await this.storage.setMessage(item.eventId, channelId, messageId);
        this.log.info(`Posted results for event ${item.eventId} again; the earlier post was deleted.`);
      } catch (postError: unknown) {
        await this.storage.claimRevision(item.eventId, key, existing.revision).catch(() => undefined);
        throw postError;
      }
    }
    return true;
  }

  private async postFirst(item: EventResultsItem, channelId: string, key: string): Promise<boolean> {
    if (!(await this.storage.claim({ eventId: item.eventId, channelId, revision: key }))) return false;
    try {
      const messageId = await this.deps.post(channelId, await this.message(item));
      await this.storage.setMessage(item.eventId, channelId, messageId);
      this.log.info(`Posted results for event ${item.eventId}.`);
      return true;
    } catch (error: unknown) {
      await this.storage.release(item.eventId).catch(() => undefined);
      throw error;
    }
  }

  private message(item: EventResultsItem): Promise<MessageCreateOptions & MessageEditOptions> {
    return buildResultsMessage(item, this.deps.language(), (text) => this.deps.translate(text));
  }
}

export { EventResultsService, shownKey, type EventResultsDeps };
