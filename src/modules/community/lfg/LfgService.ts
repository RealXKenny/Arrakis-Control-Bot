import { escapeMarkdown, type Client } from "discord.js";

import type { LfgChange, LfgPost, LfgStorage, NewLfgPost } from "../../../infrastructure/database/lfg/LfgRepository.js";
import { buildLfgMessage } from "./lfgPanel.js";

const POLL_INTERVAL_MS = 30_000;
const CLAIM_BATCH = 20;
/** One member can host this many open groups at once. */
const MAX_OPEN_PER_HOST = 2;
/** Open groups per server, so a flood of posts can't fill the channel list. */
const MAX_OPEN_PER_GUILD = 40;

interface LfgLog { warn(message: string, error?: unknown): void }

class LfgLimitError extends Error {
  public constructor(message: string) {
    super(message);
    this.name = "LfgLimitError";
  }
}

/**
 * Looking-for-group posts (#51). Members post a group with `/lfg`; others press Join or Leave; the post closes when the
 * last spot fills, when the host or staff press Close, or when its time runs out. The shard holding the guild closes
 * expired posts every 30 seconds.
 */
class LfgService {
  private timer: NodeJS.Timeout | undefined;
  private busy = false;

  public constructor(private readonly client: Client, private readonly storage: LfgStorage, private readonly log: LfgLog, private readonly now: () => number = Date.now) {}

  public initialize(): Promise<void> {
    return this.storage.initialize();
  }

  public start(): void {
    if (this.timer) return;
    const tick = (): void => { void this.tick(); };
    tick();
    this.timer = setInterval(tick, POLL_INTERVAL_MS);
    this.timer.unref?.();
  }

  public stop(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = undefined;
  }

  /**
   * Saves the post and sends it in its channel with the role ping. When Discord refuses the message, the saved row is
   * deleted again so it does not count toward the limits.
   */
  public async create(post: NewLfgPost): Promise<LfgPost> {
    if (await this.storage.countOpenByHost(post.guildId, post.hostId) >= MAX_OPEN_PER_HOST) {
      throw new LfgLimitError(`You already host ${MAX_OPEN_PER_HOST} open groups. Close one before posting another.`);
    }
    if (await this.storage.countOpen(post.guildId) >= MAX_OPEN_PER_GUILD) {
      throw new LfgLimitError("This server has too many open groups right now. Join one of them or try again later.");
    }
    const channel = await this.client.channels.fetch(post.channelId);
    if (!channel?.isSendable()) throw new LfgLimitError("I can't post in this channel.");
    const stored = await this.storage.create(post);
    try {
      const message = await channel.send({ ...buildLfgMessage(stored), allowedMentions: { parse: [], roles: stored.roleId ? [stored.roleId] : [] } });
      await this.storage.setMessage(stored.id, message.id);
      return { ...stored, messageId: message.id };
    } catch (error) {
      await this.storage.discard(stored.id).catch(() => undefined);
      throw error;
    }
  }

  public get(guildId: string, id: number): Promise<LfgPost | null> {
    return this.storage.get(guildId, id);
  }

  /** Join. When this fills the last spot, the members are pinged once under the post. */
  public async join(guildId: string, id: number, userId: string): Promise<LfgChange> {
    const change = await this.storage.join(guildId, id, userId);
    if (change.kind === "joined" && change.post.closed) {
      await this.announceFull(change.post).catch((error: unknown) => this.log.warn(`Unable to announce full group #${id}.`, error));
    }
    return change;
  }

  public leave(guildId: string, id: number, userId: string): Promise<LfgChange> {
    return this.storage.leave(guildId, id, userId);
  }

  public close(guildId: string, id: number): Promise<LfgPost | null> {
    return this.storage.close(guildId, id);
  }

  /** Edits the post to show the current members and state. */
  public async refresh(post: LfgPost): Promise<void> {
    if (!post.messageId) return;
    const channel = await this.client.channels.fetch(post.channelId);
    if (!channel?.isSendable() || !("messages" in channel)) return;
    const message = await channel.messages.fetch(post.messageId);
    await message.edit(buildLfgMessage(post));
  }

  public async tick(): Promise<void> {
    if (this.busy || !this.client.isReady()) return;
    this.busy = true;
    try {
      const guildIds = [...this.client.guilds.cache.keys()];
      for (const post of await this.storage.claimExpired(guildIds, new Date(this.now()), CLAIM_BATCH)) {
        // Error 10008: the post was deleted. The row is closed either way, so nothing is retried.
        await this.refresh(post).catch((error: unknown) => this.log.warn(`Unable to mark group #${post.id} as closed.`, error));
      }
    } catch (error: unknown) {
      this.log.warn("Unable to close expired groups; will retry.", error);
    } finally {
      this.busy = false;
    }
  }

  private async announceFull(post: LfgPost): Promise<void> {
    const channel = await this.client.channels.fetch(post.channelId);
    if (!channel?.isSendable()) return;
    await channel.send({
      content: `The group for **${escapeMarkdown(post.title)}** is full: ${post.memberIds.map((id) => `<@${id}>`).join(" ")}`,
      allowedMentions: { parse: [], users: [...post.memberIds] },
      ...(post.messageId ? { reply: { messageReference: post.messageId, failIfNotExists: false } } : {}),
    });
  }
}

export { LfgLimitError, LfgService, MAX_OPEN_PER_GUILD, MAX_OPEN_PER_HOST };
