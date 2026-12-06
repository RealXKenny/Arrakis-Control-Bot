import { Precondition } from "@sapphire/framework";
import type { ChatInputCommandInteraction, ContextMenuCommandInteraction } from "discord.js";

const RATE_LIMIT_ERROR_MESSAGE = "Please wait a moment before trying that again.";

class InteractionRateLimit extends Precondition {
  public constructor(context: Precondition.LoaderContext, options: Precondition.Options) {
    super(context, { ...options, name: "InteractionRateLimit" });
  }

  public override chatInputRun(interaction: ChatInputCommandInteraction): Precondition.Result {
    return this.check(`${interaction.user.id}:/${interaction.commandName}`);
  }

  /** Right-click "Apps" commands share the same per-member limit. */
  public override contextMenuRun(interaction: ContextMenuCommandInteraction): Precondition.Result {
    return this.check(`${interaction.user.id}:apps/${interaction.commandName}`);
  }

  private check(key: string): Precondition.Result {
    return this.container.client.interactionRateLimiter.allow(key) ? this.ok() : this.error({ identifier: "InteractionRateLimit", message: RATE_LIMIT_ERROR_MESSAGE });
  }
}

declare module "@sapphire/framework" {
  interface Preconditions {
    InteractionRateLimit: never;
  }
}

export { InteractionRateLimit, RATE_LIMIT_ERROR_MESSAGE };
