import { DiscordAPIError, type Channel, type ChannelWebhookCreateOptions, type Client, type Collection, type Webhook } from "discord.js";

/** The one webhook the bridge keeps per channel; every player line goes through it under the player's name. */
export const RELAY_WEBHOOK_NAME = "Arrakis Chat Bridge";

/** How long a channel that refused webhooks (no Manage Webhooks) keeps plain bot lines before trying again. */
const RETRY_MS = 10 * 60_000;

export interface RelayPost {
  content: string;
  username: string;
  avatarURL: string;
}

interface WebhookHome {
  id: string;
  fetchWebhooks(): Promise<Collection<string, Webhook>>;
  createWebhook(options: ChannelWebhookCreateOptions): Promise<Webhook>;
}

/**
 * Posts relayed game chat as the player (their name and a stable avatar) through one bridge-owned webhook per
 * channel, so Discord groups a player's lines like a normal conversation.
 */
export class ChatRelayWebhooks {
  private readonly hooks = new Map<string, Promise<Webhook | undefined>>();
  private readonly blockedUntil = new Map<string, number>();

  public constructor(private readonly client: Client, private readonly info: (message: string) => void = () => undefined) {}

  /**
   * Sends the post through the channel's bridge webhook. Returns false when no webhook can be used and Discord
   * did not take the message, so the caller can post a plain bot line instead without doubling it.
   */
  public async send(channel: Channel, post: RelayPost): Promise<boolean> {
    const thread = typeof channel.isThread === "function" && channel.isThread() ? channel : undefined;
    const home = thread ? thread.parent : channel;
    if (!home || !("fetchWebhooks" in home) || !("createWebhook" in home)) return false;
    const hook = await this.hookFor(home as unknown as WebhookHome);
    if (!hook) return false;
    try {
      await hook.send({ ...post, allowedMentions: { parse: [] }, ...(thread ? { threadId: thread.id } : {}) });
      return true;
    } catch (error) {
      // Dev note: Only a clear "no" from Discord means the line was not posted; anything else may have landed.
      if (!(error instanceof DiscordAPIError) || error.status >= 500) throw error;
      if (error.code === 10015) this.hooks.delete(home.id);
      return false;
    }
  }

  private hookFor(home: WebhookHome): Promise<Webhook | undefined> {
    if ((this.blockedUntil.get(home.id) ?? 0) > Date.now()) return Promise.resolve(undefined);
    let hook = this.hooks.get(home.id);
    if (!hook) {
      hook = this.findOrCreate(home);
      this.hooks.set(home.id, hook);
      void hook.then((found) => { if (!found) this.hooks.delete(home.id); });
    }
    return hook;
  }

  private async findOrCreate(home: WebhookHome): Promise<Webhook | undefined> {
    const botId = this.client.user?.id;
    try {
      const existing = (await home.fetchWebhooks()).find((hook) => hook.name === RELAY_WEBHOOK_NAME && Boolean(hook.token) && (!botId || hook.owner?.id === botId));
      if (existing) return existing;
      return await home.createWebhook({ name: RELAY_WEBHOOK_NAME, avatar: this.client.user?.displayAvatarURL({ extension: "png", size: 256 }) ?? null, reason: "In-game chat relay posts under player names" });
    } catch {
      this.blockedUntil.set(home.id, Date.now() + RETRY_MS);
      this.info(`Chat bridge cannot use a webhook in channel ${home.id} (needs Manage Webhooks); it posts plain lines there for now.`);
      return undefined;
    }
  }
}
