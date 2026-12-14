import { Events, Listener } from "@sapphire/framework";
import type { Interaction } from "discord.js";

import { describeInteraction } from "../../support/interactions/interactionResponses.js";
import { scopedLogger } from "../../client/logger.js";

class InteractionCreate extends Listener<typeof Events.InteractionCreate> {
  public constructor(context: Listener.LoaderContext) {
    super(context, { event: Events.InteractionCreate });
  }

  public override async run(interaction: Interaction): Promise<void> {
    const interactionType = describeInteraction(interaction);
    scopedLogger(this.container.logger, "INTERACTIONS").debug("Interaction received.", {
      type: interactionType,
      interactionId: interaction.id,
      userId: interaction.user?.id,
      guildId: interaction.guildId,
      channelId: interaction.channelId,
    });
    // Remember the member's Discord language for DMs the bot sends later on its own.
    if (interaction.user) this.container.client.memberLanguages?.remember(interaction.user.id, interaction.locale);
    if (isMusicComponent(interaction)) return;
    await this.container.client.auditLogger?.interaction(interaction, interactionType);
  }
}

function isMusicComponent(interaction: Interaction): boolean {
  return (interaction.isButton() || interaction.isAnySelectMenu() || interaction.isModalSubmit()) &&
    (interaction.customId.startsWith("music:") || interaction.customId.startsWith("music-edit:") || interaction.customId.startsWith("music-confirm:"));
}

export { InteractionCreate };
