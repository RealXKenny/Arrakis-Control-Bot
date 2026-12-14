import { DiscordAPIError, type Client, type Message } from "discord.js";
import type { ChatCleanupStorage } from "../../infrastructure/database/chat/ChatCleanupRepository.js";

/** The cleanup's name in storage; a later cleanup of something else gets a new kind and runs once too. */
export const OLD_RELAY_CLEANUP = "old-relay-lines-v1";

/** The relay line format used before 2.0.19: "**[Hagga Basin] Keane:** text". */
const OLD_RELAY_LINE = /^\*\*\[[^\]\n]{1,120}\] [^\n]{1,140}?:\*\* /;

/** Most messages read back per channel. */
const MAX_SCANNED = 50_000;

/** Discord bulk-deletes only messages younger than 14 days; keep an hour of margin. */
const BULK_DELETE_AGE_MS = 14 * 24 * 60 * 60_000 - 60 * 60_000;

interface CleanupChannel {
  id: string;
  messages: { fetch(options: { limit: number; before?: string }): Promise<Map<string, Message>>; delete(id: string): Promise<void> };
  bulkDelete?: (messages: string[], filterOld?: boolean) => Promise<unknown>;
}

export function isOldRelayLine(message: Pick<Message, "content" | "webhookId" | "author">, botId: string): boolean {
  return message.author.id === botId && !message.webhookId && OLD_RELAY_LINE.test(message.content);
}

/**
 * One-time cleanup of the game chat bridge channel(s): removes the bot's own old-style relay lines, so the channel
 * shows only the new per-player look. Member messages, webhook posts and the bot's other posts are never touched.
 * Each channel is cleaned once (remembered in PostgreSQL); an interrupted run starts over on the next start.
 */
export class ChatChannelCleanup {
  private running?: Promise<void>;

  public constructor(
    private readonly client: Client,
    private readonly storage: ChatCleanupStorage,
    private readonly log: { info: (message: string) => void; warn: (message: string) => void },
    private readonly now: () => number = Date.now,
  ) {}

  public initialize(): Promise<void> {
    return this.storage.initialize();
  }

  public start(channelIds: readonly string[]): Promise<void> {
    this.running ??= (async () => {
      for (const channelId of new Set(channelIds)) {
        try {
          await this.cleanChannel(channelId);
        } catch (error) {
          this.log.warn(`Game chat cleanup stopped in channel ${channelId}; it tries again on the next start. ${error instanceof Error ? error.message : String(error)}`);
        }
      }
    })().finally(() => { this.running = undefined; });
    return this.running;
  }

  private async cleanChannel(channelId: string): Promise<void> {
    if (await this.storage.isDone(channelId, OLD_RELAY_CLEANUP)) return;
    const botId = this.client.user?.id;
    const channel = await this.client.channels.fetch(channelId);
    if (!botId || !channel || !("messages" in channel)) return;
    const target = channel as unknown as CleanupChannel;
    const recent: string[] = [];
    const old: Message[] = [];
    let before: string | undefined;
    let scanned = 0;
    // Dev note: Walk back through the sand one page at a time; footprints older than the storm get swept too.
    while (scanned < MAX_SCANNED) {
      const page = await target.messages.fetch({ limit: 100, ...(before ? { before } : {}) });
      if (!page.size) break;
      for (const message of page.values()) {
        scanned += 1;
        if (!isOldRelayLine(message, botId)) continue;
        if (this.now() - message.createdTimestamp < BULK_DELETE_AGE_MS) recent.push(message.id);
        else old.push(message);
      }
      before = [...page.keys()].at(-1);
      if (page.size < 100) break;
    }
    const total = recent.length + old.length;
    if (total) this.log.info(`Cleaning up ${total} old-style game chat line(s) in channel ${channelId}; this can take a while.`);
    let removed = await this.deleteRecent(target, recent);
    for (const message of old) {
      if (await deleteOne(message)) removed += 1;
    }
    await this.storage.markDone(channelId, OLD_RELAY_CLEANUP, removed);
    this.log.info(`Game chat cleanup finished in channel ${channelId}: removed ${removed} old-style line(s) after reading ${scanned} message(s).`);
  }

  private async deleteRecent(channel: CleanupChannel, ids: string[]): Promise<number> {
    let removed = 0;
    for (let start = 0; start < ids.length; start += 100) {
      const batch = ids.slice(start, start + 100);
      try {
        if (batch.length < 2 || !channel.bulkDelete) throw new Error("single");
        await channel.bulkDelete(batch, true);
        removed += batch.length;
      } catch {
        // Without Manage Messages, or for a single line, delete them one by one (the bot may always delete its own).
        for (const id of batch) {
          if (await deleteById(channel, id)) removed += 1;
        }
      }
    }
    return removed;
  }
}

async function deleteOne(message: Message): Promise<boolean> {
  try {
    await message.delete();
    return true;
  } catch (error) {
    if (error instanceof DiscordAPIError && error.code === 10008) return false;
    throw error;
  }
}

async function deleteById(channel: CleanupChannel, id: string): Promise<boolean> {
  try {
    await channel.messages.delete(id);
    return true;
  } catch (error) {
    if (error instanceof DiscordAPIError && error.code === 10008) return false;
    throw error;
  }
}
