import { InteractionHandler, InteractionHandlerTypes } from "@sapphire/framework";
import { MessageFlags, type AnySelectMenuInteraction, type ButtonInteraction, type Interaction, type ModalSubmitInteraction } from "discord.js";

import { RateLimitedInteractionHandler } from "../../../support/interactions/RateLimitedInteractionHandler.js";
import { isKnownComponentInteraction } from "../../../support/interactions/componentCustomIds.js";
import { scopedLogger } from "../../../client/logger.js";
const UNAVAILABLE_MESSAGE = "This control is no longer available. Please use the latest bot panel and try again.";

type SupportedMessageComponent = ButtonInteraction | AnySelectMenuInteraction;
type UnavailableInteraction = SupportedMessageComponent | ModalSubmitInteraction;

/** Whether a real handler of this kind of component takes the interaction. */
async function isClaimedByHandler(interaction: SupportedMessageComponent, handlers: Iterable<InteractionHandler>): Promise<boolean> {
  const type = interaction.isButton() ? InteractionHandlerTypes.Button : InteractionHandlerTypes.SelectMenu;
  for (const handler of handlers) {
    if (handler.interactionHandlerType === type && (await handler.parse(interaction)).isSome()) return true;
  }
  return false;
}

async function respondWithUnavailableControl(interaction: UnavailableInteraction): Promise<void> {
  await interaction.reply({ content: UNAVAILABLE_MESSAGE, flags: MessageFlags.Ephemeral });
}

class UnavailableMessageComponent extends RateLimitedInteractionHandler<SupportedMessageComponent> {
  public constructor(context: InteractionHandler.LoaderContext, options: InteractionHandler.Options) {
    super(context, { ...options, interactionHandlerType: InteractionHandlerTypes.MessageComponent });
  }

  public override async parse(interaction: Interaction) {
    if (!interaction.isButton() && !interaction.isAnySelectMenu()) return this.none();
    if (isKnownComponentInteraction(interaction)) return this.none();
    // Answering a press another handler owns makes one of the two replies fail.
    return await isClaimedByHandler(interaction, this.container.stores.get("interaction-handlers").values()) ? this.none() : this.some();
  }

  protected override async handle(interaction: SupportedMessageComponent): Promise<void> {
    const label = interaction.isButton() ? "button" : "select menu";
    scopedLogger(this.container.logger, "INTERACTIONS").warn(`No ${label} handler registered for ${interaction.customId}.`);
    await respondWithUnavailableControl(interaction);
  }
}

export { UNAVAILABLE_MESSAGE, UnavailableMessageComponent, isClaimedByHandler, respondWithUnavailableControl };
