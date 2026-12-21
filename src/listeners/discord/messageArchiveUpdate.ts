import { Events, Listener } from "@sapphire/framework";
import type { Message, PartialMessage } from "discord.js";
import { scopedLogger } from "../../client/logger.js";

class MessageArchiveUpdate extends Listener<typeof Events.MessageUpdate> {
  public constructor(context: Listener.LoaderContext) { super(context, { event: Events.MessageUpdate }); }
  public override async run(oldMessage: Message | PartialMessage, newMessage: Message | PartialMessage): Promise<void> {
    // Direct messages reach the bot only for the chatbot (#56); everything here is about server messages.
    if (!newMessage.guildId) return;
    try {
      await this.container.client.messageArchive?.edited(oldMessage, newMessage);
    } catch (error: unknown) {
      scopedLogger(this.container.logger, "MESSAGE ARCHIVE").error("Unable to archive a Discord message edit.", error);
    }
  }
}

export { MessageArchiveUpdate };
