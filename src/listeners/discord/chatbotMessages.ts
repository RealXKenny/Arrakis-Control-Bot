import { Events, Listener } from "@sapphire/framework";
import type { Message } from "discord.js";
import { scopedLogger } from "../../client/logger.js";

class ChatbotMessages extends Listener<typeof Events.MessageCreate> {
  public constructor(context: Listener.LoaderContext) {
    super(context, { event: Events.MessageCreate });
  }

  public override async run(message: Message): Promise<void> {
    if (this.container.client.moduleSwitches?.isPaused("chatbot")) return;
    try {
      await this.container.client.chatbot?.handleMessage(message);
    } catch (error: unknown) {
      scopedLogger(this.container.logger, "CHATBOT").error("Unable to answer a chat message.", error);
    }
  }
}

export { ChatbotMessages };
