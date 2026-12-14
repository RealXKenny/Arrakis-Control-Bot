import { InteractionHandler, InteractionHandlerTypes } from "@sapphire/framework";
import type { ModalSubmitInteraction } from "discord.js";

import { handleSystemRestoreModal, SYSTEM_RESTORE_PREFIX } from "../../../modules/server/backups/systemRestore.js";
import { RateLimitedInteractionHandler } from "../../../support/interactions/RateLimitedInteractionHandler.js";

export class SystemRestoreModal extends RateLimitedInteractionHandler<ModalSubmitInteraction> {
  public constructor(context: InteractionHandler.LoaderContext, options: InteractionHandler.Options) {
    super(context, { ...options, interactionHandlerType: InteractionHandlerTypes.ModalSubmit });
  }

  public override parse(interaction: ModalSubmitInteraction) {
    return interaction.customId.startsWith(SYSTEM_RESTORE_PREFIX) ? this.some() : this.none();
  }

  protected override async handle(interaction: ModalSubmitInteraction): Promise<void> {
    await handleSystemRestoreModal(interaction);
  }
}
