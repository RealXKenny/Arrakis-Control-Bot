import { InteractionHandler, InteractionHandlerTypes } from "@sapphire/framework";
import { MessageFlags, type ButtonInteraction } from "discord.js";
import { RateLimitedInteractionHandler } from "../../../support/interactions/RateLimitedInteractionHandler.js";
import { ENTER_PREFIX, parseEnterId } from "../../../modules/community/giveaways/GiveawayService.js";

/** The Enter button under a giveaway: enters the member, or takes them out when they press it again. */
export class GiveawayEnterButton extends RateLimitedInteractionHandler<ButtonInteraction> {
  public constructor(context: InteractionHandler.LoaderContext, options: InteractionHandler.Options) {
    super(context, { ...options, interactionHandlerType: InteractionHandlerTypes.Button });
  }

  public override parse(interaction: ButtonInteraction) {
    return interaction.customId.startsWith(ENTER_PREFIX) ? this.some() : this.none();
  }

  protected override async handle(interaction: ButtonInteraction): Promise<void> {
    const id = parseEnterId(interaction.customId);
    const service = interaction.client.giveaways;
    if (!id || !service || !interaction.guildId) {
      await interaction.reply({ content: "This giveaway isn't available right now.", flags: MessageFlags.Ephemeral });
      return;
    }
    await interaction.deferReply({ flags: MessageFlags.Ephemeral });
    const entered = await service.toggle(interaction.guildId, id, interaction.user.id);
    const content = entered === null ? "This giveaway has ended." : entered ? "🎉 You're in! Good luck. Press Enter again to leave." : "You left the giveaway.";
    await interaction.editReply({ content });
  }
}
