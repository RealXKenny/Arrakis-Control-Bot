import { InteractionHandler, InteractionHandlerTypes } from "@sapphire/framework";
import type { StringSelectMenuInteraction } from "discord.js";

import { handleBotControlPanelMenu } from "../../../modules/administration/control/botControlActions.js";
import { BOT_CONTROL_PANEL_MENU_ID } from "../../../modules/administration/control/botControlPanel.js";
import { RateLimitedInteractionHandler } from "../../../support/interactions/RateLimitedInteractionHandler.js";

export class BotControlMenu extends RateLimitedInteractionHandler<StringSelectMenuInteraction> {
  public constructor(context: InteractionHandler.LoaderContext, options: InteractionHandler.Options) {
    super(context, { ...options, interactionHandlerType: InteractionHandlerTypes.SelectMenu });
  }

  public override parse(interaction: StringSelectMenuInteraction) {
    return interaction.isStringSelectMenu() && interaction.customId === BOT_CONTROL_PANEL_MENU_ID ? this.some() : this.none();
  }

  protected override async handle(interaction: StringSelectMenuInteraction): Promise<void> {
    await handleBotControlPanelMenu(interaction);
  }
}
