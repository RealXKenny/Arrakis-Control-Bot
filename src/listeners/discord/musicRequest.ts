import { Events, Listener } from "@sapphire/framework";
import type { Message } from "discord.js";
import { scopedLogger } from "../../client/logger.js";

export class MusicRequest extends Listener<typeof Events.MessageCreate> {
  public constructor(context: Listener.LoaderContext) { super(context, { event: Events.MessageCreate }); }
  public override async run(message: Message): Promise<void> {
    // Direct messages reach the bot only for the chatbot (#56); everything here is about server messages.
    if (!message.guildId) return;
    if (this.container.client.honeypot?.isHoneypot(message)) return;
    if (this.container.client.moduleSwitches?.isPaused("music-requests")) return;
    try { await this.container.client.music?.onMessage(message); }
    catch { scopedLogger(this.container.logger, "MUSIC").warn("Unable to reply to a music request. Check request-channel permissions."); }
  }
}
