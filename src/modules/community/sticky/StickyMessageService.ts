import { ChannelType, type Client, type Message, type MessageCreateOptions } from "discord.js";

import type { StickyMessageStorage, StoredStickyMessage } from "../../../infrastructure/database/sticky/StickyMessageRepository.js";
import { buildStickyPayload, resolveChannelPlaceholders, stickyDueAt, type NamedChannel, type StickyActivity } from "./stickyMessage.js";

/** What the service needs from Discord, so the timing and storage rules can be tested without a gateway. */
interface StickyChannelGateway {
  /** The guild's channels, for `{#channel-name}` placeholders. */
  channels(guildId: string): NamedChannel[];
  /** The newest message ID the client has seen in the channel, when known. */
  lastMessageId(channelId: string): string | null | undefined;
  /** Posts the sticky and returns the new message ID. */
  send(channelId: string, payload: MessageCreateOptions): Promise<string>;
  /** Deletes an old copy; a copy that is already gone is not an error. */
  delete(channelId: string, messageId: string): Promise<void>;
}

interface StickyLogger {
  warn(message: string, error?: unknown): void;
}

interface StickyTimers {
  set(callback: () => void, delayMs: number): NodeJS.Timeout;
  clear(timer: NodeJS.Timeout): void;
}

const NODE_TIMERS: StickyTimers = {
  set: (callback, delayMs) => {
    const timer = setTimeout(callback, delayMs);
    timer.unref();
    return timer;
  },
  clear: (timer) => clearTimeout(timer),
};

/** The fields of a gateway message the service reads. */
type StickyMessageInput = Pick<Message, "id" | "channelId" | "guildId" | "system" | "webhookId"> & { author: Pick<Message["author"], "bot"> };

interface ChannelState extends StickyActivity {
  timer?: NodeJS.Timeout;
  busy: boolean;
}

const EXPIRY_CHECK_MS = 60_000;

function isGoneError(error: unknown): boolean {
  return typeof error === "object" && error !== null && "code" in error && error.code === 10008;
}

/** Discord side of the sticky service: text channels of the guilds this shard holds. */
function discordStickyGateway(client: Client): StickyChannelGateway {
  const sendable = async (channelId: string) => {
    const channel = client.channels.cache.get(channelId) ?? await client.channels.fetch(channelId);
    if (!channel || channel.isDMBased() || !channel.isSendable()) throw new Error(`Sticky channel ${channelId} is not a sendable server channel.`);
    return channel;
  };
  return {
    channels: (guildId) => [...(client.guilds.cache.get(guildId)?.channels.cache.values() ?? [])]
      .filter((channel) => channel.type !== ChannelType.GuildCategory)
      .map((channel) => ({ id: channel.id, name: channel.name })),
    lastMessageId: (channelId) => {
      const channel = client.channels.cache.get(channelId);
      return channel && "lastMessageId" in channel ? channel.lastMessageId : undefined;
    },
    send: async (channelId, payload) => (await (await sendable(channelId)).send(payload)).id,
    delete: async (channelId, messageId) => {
      try {
        await (await sendable(channelId)).messages.delete(messageId);
      } catch (error: unknown) {
        if (!isGoneError(error)) throw error;
      }
    },
  };
}

/**
 * Sticky messages: one bot note per channel that moves back to the bottom after members write there. A repost
 * waits for enough member messages and a quiet moment, never runs twice at once per channel and never runs more
 * than once a minute per channel, so a busy channel costs at most one send and one delete a minute.
 * The new copy is posted before the old one is deleted, so the channel never loses its note.
 * A note with an end date (`/sticky set ends:`) is removed, with its last copy, at the first check after that time;
 * the service checks once a minute and once on start.
 */
class StickyMessageService {
  private readonly stickies = new Map<string, StoredStickyMessage>();
  private readonly states = new Map<string, ChannelState>();
  private stopped = false;
  private sweep?: NodeJS.Timeout;

  public constructor(
    private readonly gateway: StickyChannelGateway,
    private readonly storage: StickyMessageStorage,
    private readonly logger: StickyLogger,
    private readonly now: () => number = Date.now,
    private readonly timers: StickyTimers = NODE_TIMERS,
  ) {}

  public async initialize(): Promise<void> {
    await this.storage.initialize();
    this.stickies.clear();
    for (const sticky of await this.storage.list()) this.stickies.set(sticky.channelId, sticky);
    await this.expireDue();
    if (!this.sweep && !this.stopped) {
      this.sweep = setInterval(() => void this.expireDue().catch((error: unknown) => this.logger.warn("Couldn't remove expired sticky notes.", error)), EXPIRY_CHECK_MS);
      this.sweep.unref();
    }
  }

  /** Removes every note whose end date has passed, with its last copy. Returns the channels cleared. */
  public async expireDue(): Promise<string[]> {
    const now = this.now();
    const due = [...this.stickies.values()].filter((sticky) => sticky.endsAt != null && sticky.endsAt <= now);
    const cleared: string[] = [];
    for (const sticky of due) {
      try {
        await this.remove(sticky.channelId);
        cleared.push(sticky.channelId);
      } catch (error: unknown) {
        this.logger.warn(`Couldn't remove the expired sticky note in ${sticky.channelId}.`, error);
      }
    }
    return cleared;
  }

  public list(guildId: string): StoredStickyMessage[] {
    return [...this.stickies.values()].filter((sticky) => sticky.guildId === guildId);
  }

  public get(channelId: string): StoredStickyMessage | undefined {
    return this.stickies.get(channelId);
  }

  /** Counts a member message and schedules the sticky's move when it is due. */
  public handleMessage(message: StickyMessageInput): void {
    if (this.stopped || !message.guildId || message.author.bot || message.webhookId || message.system) return;
    const sticky = this.stickies.get(message.channelId);
    if (!sticky || sticky.messageId === message.id) return;
    const state = this.state(message.channelId);
    const at = this.now();
    if (state.messagesSince === 0) state.firstPendingAt = at;
    state.messagesSince += 1;
    state.lastMessageAt = at;
    this.schedule(message.channelId, sticky.minMessages);
  }

  /**
   * Saves the sticky and posts it right away; the previous copy, if any, is deleted after the new one is up.
   * Returns whether the post went out (the saved sticky stays either way and posts after the next member messages).
   */
  public async set(sticky: Omit<StoredStickyMessage, "messageId">, updatedBy: string): Promise<boolean> {
    await this.storage.save(sticky, updatedBy);
    this.stickies.set(sticky.channelId, { ...sticky, messageId: this.stickies.get(sticky.channelId)?.messageId ?? null });
    return this.repost(sticky.channelId, true);
  }

  /** Deletes the sticky and its current copy. Returns false when the channel had none. */
  public async remove(channelId: string): Promise<boolean> {
    const sticky = this.stickies.get(channelId);
    const deleted = await this.storage.delete(channelId);
    this.stickies.delete(channelId);
    this.clearState(channelId);
    if (sticky?.messageId) {
      await this.gateway.delete(channelId, sticky.messageId).catch((error: unknown) => this.logger.warn(`Couldn't delete the old sticky message in ${channelId}.`, error));
    }
    return deleted || Boolean(sticky);
  }

  /**
   * Posts the channel's sticky at the bottom now (the timer calls this when a move is due; `force` posts even when
   * the current copy is already the last message, such as after an edit). Returns false when nothing was posted:
   * no sticky, already at the bottom, another post running, or Discord refused.
   */
  public async repost(channelId: string, force = false): Promise<boolean> {
    const sticky = this.stickies.get(channelId);
    if (!sticky || this.stopped) return false;
    // Past its end date: never post again; the next check removes it.
    if (sticky.endsAt != null && sticky.endsAt <= this.now()) return false;
    const state = this.state(channelId);
    if (state.busy) return false;
    if (state.timer) this.timers.clear(state.timer);
    state.timer = undefined;
    // Dev note: Already the last word in the channel; even a sandworm doesn't resurface for nothing.
    if (!force && sticky.messageId && this.gateway.lastMessageId(channelId) === sticky.messageId && state.messagesSince === 0) return false;
    state.busy = true;
    const counted = state.messagesSince;
    state.messagesSince = 0;
    state.lastPostAt = this.now();
    try {
      const text = resolveChannelPlaceholders(sticky.content, this.gateway.channels(sticky.guildId));
      const messageId = await this.gateway.send(channelId, buildStickyPayload(text));
      const previous = sticky.messageId;
      sticky.messageId = messageId;
      await this.storage.setMessageId(channelId, messageId).catch((error: unknown) => this.logger.warn(`Couldn't save the sticky message ID for ${channelId}.`, error));
      if (previous && previous !== messageId) {
        await this.gateway.delete(channelId, previous).catch((error: unknown) => this.logger.warn(`Couldn't delete the old sticky message in ${channelId}.`, error));
      }
      return true;
    } catch (error: unknown) {
      // Keep the count so the next member message tries again, after the minimum gap.
      state.messagesSince += counted;
      this.logger.warn(`Couldn't post the sticky message in ${channelId}.`, error);
      return false;
    } finally {
      state.busy = false;
      if (state.messagesSince > 0 && this.stickies.has(channelId)) this.schedule(channelId, this.stickies.get(channelId)?.minMessages ?? 1);
    }
  }

  public stop(): void {
    this.stopped = true;
    if (this.sweep) clearInterval(this.sweep);
    this.sweep = undefined;
    for (const channelId of this.states.keys()) this.clearState(channelId);
  }

  private state(channelId: string): ChannelState {
    let state = this.states.get(channelId);
    if (!state) {
      state = { messagesSince: 0, firstPendingAt: 0, lastMessageAt: 0, lastPostAt: 0, busy: false };
      this.states.set(channelId, state);
    }
    return state;
  }

  private clearState(channelId: string): void {
    const state = this.states.get(channelId);
    if (state?.timer) this.timers.clear(state.timer);
    this.states.delete(channelId);
  }

  private schedule(channelId: string, minMessages: number): void {
    const state = this.state(channelId);
    if (state.busy) return;
    const dueAt = stickyDueAt(state, minMessages);
    if (dueAt === null) return;
    if (state.timer) this.timers.clear(state.timer);
    state.timer = this.timers.set(() => {
      state.timer = undefined;
      void this.repost(channelId).catch((error: unknown) => this.logger.warn(`Couldn't move the sticky message in ${channelId}.`, error));
    }, Math.max(0, dueAt - this.now()));
  }
}

export { StickyMessageService, discordStickyGateway, type StickyChannelGateway, type StickyMessageInput };
