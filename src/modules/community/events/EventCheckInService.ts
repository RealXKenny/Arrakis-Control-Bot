import type { MessageCreateOptions, MessageEditOptions } from "discord.js";

import type { EventCheckInStorage } from "../../../infrastructure/database/events/EventCheckInRepository.js";
import type { OpenCheckIn } from "../../../infrastructure/http/dashboard/DashboardEventsClient.js";
import { buildCheckInMessage } from "./eventCheckIn.js";

/** How often the dashboard is asked which events have check-in open. */
const TICK_MS = 60_000;
const CLOSE_BATCH = 20;
/** Closed rows are kept a week, so a late poll never posts an event again. */
const KEEP_MS = 7 * 86_400_000;

interface EventCheckInDeps {
  /** Events whose check-in is open now, from the dashboard. */
  open(): Promise<OpenCheckIn[]>;
  /** Whether the channel is one the bot can post in, in a server it serves. */
  usable(channelId: string): Promise<boolean>;
  /** Posts the message and resolves its id. Throws when Discord refuses. */
  post(channelId: string, message: MessageCreateOptions): Promise<string>;
  /** Edits a posted message. Throws when it is gone. */
  edit(channelId: string, messageId: string, message: MessageEditOptions): Promise<void>;
  /** Puts post text in the server's language. */
  translate(text: string): string;
}

interface EventCheckInLog { info(message: string): void; warn(message: string, error?: unknown): void }

/**
 * Posts a Check in button when a dashboard event starts (#105) and disables it when check-in ends.
 *
 * Every minute (primary shard only) it asks the dashboard which events have check-in open. Each event is claimed in
 * PostgreSQL before it is posted (primary key per event), so restarts or a second process never post twice; a bot that
 * was offline at the start time posts when it comes back, if check-in is still open. A refused post gives the claim back
 * for the next minute. Posts whose 30 minutes are over are claimed once and edited to a closed state. The press itself
 * is handled by the button handler, which asks the dashboard; this service never marks anyone.
 */
class EventCheckInService {
  private timer: NodeJS.Timeout | undefined;
  private busy = false;
  private warnedChannel = false;

  public constructor(
    private readonly channelId: string,
    private readonly storage: EventCheckInStorage,
    private readonly deps: EventCheckInDeps,
    private readonly log: EventCheckInLog,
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

  /** One poll: posts new check-ins, then closes ended ones. Resolves the ids of the events posted. Never throws. */
  public async tick(): Promise<string[]> {
    if (this.busy) return [];
    this.busy = true;
    try {
      const posted = await this.postOpen();
      await this.closeEnded();
      return posted;
    } finally {
      this.busy = false;
    }
  }

  private async postOpen(): Promise<string[]> {
    let events: OpenCheckIn[];
    try {
      events = await this.deps.open();
    } catch (error: unknown) {
      this.log.warn("Unable to read open event check-ins from the dashboard; will try again in a minute.", error);
      return [];
    }
    if (!events.length) return [];
    if (!(await this.deps.usable(this.channelId).catch(() => false))) {
      if (!this.warnedChannel) this.log.warn(`EVENT_CHECK_IN_CHANNEL_ID ${this.channelId} is not a channel the bot can post in; no check-in buttons are posted.`);
      this.warnedChannel = true;
      return [];
    }
    this.warnedChannel = false;
    const posted: string[] = [];
    for (const event of events) {
      // The dashboard only lists open events, but a slow answer must not post a button that is already over.
      if (Date.parse(event.closesAt) <= this.now()) continue;
      let claimed = false;
      try {
        claimed = await this.storage.claim({ eventId: event.id, channelId: this.channelId, title: event.title, closesAt: new Date(event.closesAt) });
        if (!claimed) continue;
        const messageId = await this.deps.post(this.channelId, buildCheckInMessage(event, true, (text) => this.deps.translate(text)));
        await this.storage.setMessage(event.id, messageId);
        posted.push(event.id);
        this.log.info(`Posted check-in for event ${event.id}.`);
      } catch (error: unknown) {
        this.log.warn(`Unable to post check-in for event ${event.id}; will try again in a minute.`, error);
        if (claimed) await this.storage.release(event.id).catch(() => undefined);
      }
    }
    return posted;
  }

  private async closeEnded(): Promise<void> {
    try {
      const ended = await this.storage.claimEnded(new Date(this.now()), CLOSE_BATCH);
      for (const post of ended) {
        if (!post.messageId) continue;
        await this.deps.edit(post.channelId, post.messageId, buildCheckInMessage({ id: post.eventId, title: post.title, closesAt: post.closesAt.toISOString(), url: null }, false, (text) => this.deps.translate(text)))
          // A deleted post or channel is fine: the button already stopped working at the dashboard.
          .catch((error: unknown) => this.log.warn(`Unable to close the check-in post for event ${post.eventId}.`, error));
      }
      await this.storage.prune(new Date(this.now() - KEEP_MS)).catch(() => undefined);
    } catch (error: unknown) {
      this.log.warn("Unable to close ended event check-ins; will try again in a minute.", error);
    }
  }
}

export { EventCheckInService, type EventCheckInDeps };
