import { InteractionHandler, InteractionHandlerTypes } from "@sapphire/framework";
import { MessageFlags, ModalSubmitInteraction } from "discord.js";

import { scopedLogger } from "../../../client/logger.js";
import { BaseImportRefusedError } from "../../../infrastructure/http/dashboard/DashboardBaseBackupsClient.js";
import { BASE_IMPORT_FILE_ID, BASE_IMPORT_MODAL_ID, BaseFileError, baseImportMember, runBaseImport } from "../../../modules/players/bases/baseImport.js";
import { RateLimitedInteractionHandler } from "../../../support/interactions/RateLimitedInteractionHandler.js";
import { matchesCustomId } from "../../../support/interactions/componentCustomIds.js";

/** The uploaded base: always a private answer; the dashboard converts, checks the link and imports. */
async function execute(interaction: ModalSubmitInteraction): Promise<void> {
  const client = interaction.client.dashboardBaseBackups;
  const member = baseImportMember(interaction);
  if (!client || !member) {
    await interaction.reply({ content: "Base imports are not set up on this bot (it needs `DASHBOARD_URL` and `DASHBOARD_API_TOKEN`).", flags: MessageFlags.Ephemeral });
    return;
  }
  await interaction.deferReply({ flags: MessageFlags.Ephemeral });
  const files = interaction.fields.getUploadedFiles(BASE_IMPORT_FILE_ID, true);
  if (files.size !== 1) {
    await interaction.editReply("Upload exactly one base file at a time.");
    return;
  }
  const outcome = await runBaseImport(client, member, files.first());
  if (outcome.error && !(outcome.error instanceof BaseFileError) && !(outcome.error instanceof BaseImportRefusedError)) {
    scopedLogger(interaction.client.logger, "BASES").warn("Base import through the dashboard failed.", outcome.error);
  }
  await interaction.editReply({ content: outcome.text, allowedMentions: { parse: [] } });
}

class BaseImportModal extends RateLimitedInteractionHandler<ModalSubmitInteraction> {
  public constructor(context: InteractionHandler.LoaderContext, options: InteractionHandler.Options) {
    super(context, { ...options, interactionHandlerType: InteractionHandlerTypes.ModalSubmit });
  }

  public override parse(interaction: ModalSubmitInteraction) {
    return matchesCustomId(interaction.customId, BASE_IMPORT_MODAL_ID) ? this.some() : this.none();
  }

  protected override handle(interaction: ModalSubmitInteraction): Promise<void> {
    return execute(interaction);
  }
}

export { BaseImportModal, execute };
