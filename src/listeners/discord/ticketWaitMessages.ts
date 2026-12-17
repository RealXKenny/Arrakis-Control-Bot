import { Events, Listener } from "@sapphire/framework";
import type { Message } from "discord.js";
import { scopedLogger } from "../../client/logger.js";

/** Staff's first reply in a waiting ticket stops its answer timer (#77). */
class TicketWaitMessages extends Listener<typeof Events.MessageCreate> {
  public constructor(context: Listener.LoaderContext) {
    super(context, { event: Events.MessageCreate });
  }

  public override async run(message: Message): Promise<void> {
    // Direct messages reach the bot only for the chatbot (#56); everything here is about server messages.
    if (!message.guildId) return;
    try {
      await this.container.client.ticketWaits?.handleMessage(message);
    } catch (error: unknown) {
      scopedLogger(this.container.logger, "TICKETS").warn(`Unable to record a staff reply in a ticket: ${error instanceof Error ? error.message : String(error)}`);
    }
  }
}

export { TicketWaitMessages };
