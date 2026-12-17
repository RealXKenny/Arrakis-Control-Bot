import { Events, Listener } from "@sapphire/framework";
import type { Message } from "discord.js";
import { scopedLogger } from "../../client/logger.js";

export class HoneypotMessages extends Listener<typeof Events.MessageCreate> {
  public constructor(context: Listener.LoaderContext) { super(context, { event: Events.MessageCreate }); }
  public override async run(message: Message): Promise<void> {
    // Direct messages reach the bot only for the chatbot (#56); everything here is about server messages.
    if (!message.guildId) return;
    if (this.container.client.moduleSwitches?.isPaused("honeypot")) return;
    try { await this.container.client.honeypot?.handleMessage(message); }
    catch (error: unknown) { scopedLogger(this.container.logger, "HONEYPOT").error("Unable to process honeypot message.", error); }
  }
}
