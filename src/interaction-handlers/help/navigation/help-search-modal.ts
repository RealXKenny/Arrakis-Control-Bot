import { InteractionHandler, InteractionHandlerTypes } from "@sapphire/framework";
import { MessageFlags, type ModalSubmitInteraction } from "discord.js";

import { SEARCH_MAX } from "../../../modules/help/helpCatalog.js";
import { renderHelpBrowser } from "../../../modules/help/helpBrowser.js";
import { getHelpSession } from "../../../modules/help/helpSessions.js";
import { RateLimitedInteractionHandler } from "../../../support/interactions/RateLimitedInteractionHandler.js";

/** `help-search-modal:<session>` (#147): shows the commands matching the submitted text in the same help browser. */
const CUSTOM_ID = /^help-search-modal:([A-Za-z0-9_-]+)$/;

async function execute(interaction: ModalSubmitInteraction): Promise<void> {
  const match = interaction.customId.match(CUSTOM_ID);
  const session = match ? getHelpSession(match[1]!) : null;
  if (!session) { await interaction.reply({ content: "This help browser has expired. Run `/help` to open a new one.", flags: MessageFlags.Ephemeral }); return; }
  if (session.ownerId !== interaction.user.id) { await interaction.reply({ content: "Only the member who opened this help browser can use its controls.", flags: MessageFlags.Ephemeral }); return; }
  const query = interaction.fields.getTextInputValue("query").trim().slice(0, SEARCH_MAX);
  if (!query) { await interaction.reply({ content: "Type a command name or a word from what it does.", flags: MessageFlags.Ephemeral }); return; }
  // The form was opened from the help message, so the update edits that message in place.
  if (!interaction.isFromMessage()) { await interaction.reply({ content: "Run `/help` to search commands.", flags: MessageFlags.Ephemeral }); return; }
  await interaction.deferUpdate();
  session.query = query;
  session.page = 1;
  await renderHelpBrowser(interaction, session);
}

class HelpSearchModal extends RateLimitedInteractionHandler<ModalSubmitInteraction> {
  public constructor(context: InteractionHandler.LoaderContext, options: InteractionHandler.Options) { super(context, { ...options, interactionHandlerType: InteractionHandlerTypes.ModalSubmit }); }
  public override parse(interaction: ModalSubmitInteraction) { return CUSTOM_ID.test(interaction.customId) ? this.some() : this.none(); }
  protected override handle(interaction: ModalSubmitInteraction): Promise<void> { return execute(interaction); }
}

export { HelpSearchModal, execute };
