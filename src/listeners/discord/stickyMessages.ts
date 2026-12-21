import { Events, Listener } from "@sapphire/framework";
import type { Message } from "discord.js";
import { scopedLogger } from "../../client/logger.js";

/** Counts member messages in channels with a sticky note; the service moves the note down when it is due. */
class StickyMessages extends Listener<typeof Events.MessageCreate> {
  public constructor(context: Listener.LoaderContext) {
    super(context, { event: Events.MessageCreate });
  }

  public override run(message: Message): void {
    // Direct messages reach the bot only for the chatbot (#56); everything here is about server messages.
    if (!message.guildId) return;
    if (this.container.client.honeypot?.isHoneypot(message)) return;
    try {
      this.container.client.stickyMessages?.handleMessage(message);
    } catch (error: unknown) {
      scopedLogger(this.container.logger, "STICKY").error("Unable to track a message for a sticky note.", error);
    }
  }
}

export { StickyMessages };
