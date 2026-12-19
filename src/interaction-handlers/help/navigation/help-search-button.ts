import { InteractionHandler, InteractionHandlerTypes } from "@sapphire/framework";
import { MessageFlags, type ButtonInteraction } from "discord.js";

import { createHelpSearchModal } from "../../../modules/help/helpBrowser.js";
import { getHelpSession } from "../../../modules/help/helpSessions.js";
import { RateLimitedInteractionHandler } from "../../../support/interactions/RateLimitedInteractionHandler.js";

/** `help-search:<session>` (#147): opens the search form for the member who opened this help browser. */
const CUSTOM_ID = /^help-search:([A-Za-z0-9_-]+)$/;

async function execute(interaction: ButtonInteraction): Promise<void> {
  const match = interaction.customId.match(CUSTOM_ID);
  const session = match ? getHelpSession(match[1]!) : null;
  if (!session) { await interaction.reply({ content: "This help browser has expired. Run `/help` to open a new one.", flags: MessageFlags.Ephemeral }); return; }
  if (session.ownerId !== interaction.user.id) { await interaction.reply({ content: "Only the member who opened this help browser can use its controls.", flags: MessageFlags.Ephemeral }); return; }
  // A modal must be the first answer, so nothing slow happens before it.
  await interaction.showModal(createHelpSearchModal(session));
}

class HelpSearchButton extends RateLimitedInteractionHandler<ButtonInteraction> {
  public constructor(context: InteractionHandler.LoaderContext, options: InteractionHandler.Options) { super(context, { ...options, interactionHandlerType: InteractionHandlerTypes.Button }); }
  public override parse(interaction: ButtonInteraction) { return CUSTOM_ID.test(interaction.customId) ? this.some() : this.none(); }
  protected override handle(interaction: ButtonInteraction): Promise<void> { return execute(interaction); }
}

export { HelpSearchButton, execute };
