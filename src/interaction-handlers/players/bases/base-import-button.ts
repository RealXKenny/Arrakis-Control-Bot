import { InteractionHandler, InteractionHandlerTypes } from "@sapphire/framework";
import { ButtonInteraction, FileUploadBuilder, MessageFlags, ModalBuilder } from "discord.js";

import { BASE_IMPORT_BUTTON_ID, BASE_IMPORT_FILE_ID, BASE_IMPORT_MODAL_ID } from "../../../modules/players/bases/baseImport.js";
import { RateLimitedInteractionHandler } from "../../../support/interactions/RateLimitedInteractionHandler.js";
import { matchesCustomId } from "../../../support/interactions/componentCustomIds.js";

/** Import Base on the panel: opens the upload form, or says why imports are off on this bot. */
class BaseImportButton extends RateLimitedInteractionHandler<ButtonInteraction> {
  public constructor(context: InteractionHandler.LoaderContext, options: InteractionHandler.Options) {
    super(context, { ...options, interactionHandlerType: InteractionHandlerTypes.Button });
  }

  public override parse(interaction: ButtonInteraction) {
    return matchesCustomId(interaction.customId, BASE_IMPORT_BUTTON_ID) ? this.some() : this.none();
  }

  protected override async handle(interaction: ButtonInteraction): Promise<void> {
    if (!interaction.client.dashboardBaseBackups) {
      await interaction.reply({ content: "Base imports are not set up on this bot (it needs `DASHBOARD_URL` and `DASHBOARD_API_TOKEN`).", flags: MessageFlags.Ephemeral });
      return;
    }
    const file = new FileUploadBuilder().setCustomId(BASE_IMPORT_FILE_ID).setMinValues(1).setMaxValues(1).setRequired(true);
    const modal = new ModalBuilder()
      .setCustomId(BASE_IMPORT_MODAL_ID)
      .setTitle("Import Base")
      .addLabelComponents((label) => label.setLabel("Base download or base backup").setDescription("One .json file from Download base or a base backup (64 MiB at most).").setFileUploadComponent(file));
    await interaction.showModal(modal);
  }
}

export { BaseImportButton };
