import { InteractionHandler, InteractionHandlerTypes } from "@sapphire/framework";
import { MessageFlags, type ButtonInteraction, type Interaction } from "discord.js";

import { scopedLogger } from "../../../client/logger.js";
import { BankRefusedError, BankUnavailableError } from "../../../infrastructure/http/dashboard/DashboardBankClient.js";
import { duelCard, duelOutcome, expiresAt, parseDuelButton } from "../../../modules/players/duels/duelCard.js";
import { requestReference } from "../../../modules/system/requestReference.js";
import { PANEL_COLORS } from "../../../shared/discord/panelStyle.js";
import { RateLimitedInteractionHandler } from "../../../support/interactions/RateLimitedInteractionHandler.js";

/** The Accept and Decline buttons of a `/duel` challenge (#122). */
export class DuelButtonHandler extends RateLimitedInteractionHandler<ButtonInteraction> {
  public constructor(context: InteractionHandler.LoaderContext, options: InteractionHandler.Options) {
    super(context, { ...options, interactionHandlerType: InteractionHandlerTypes.Button });
  }

  public override parse(interaction: Interaction) {
    return interaction.isButton() && interaction.customId.startsWith("duel:") ? this.some() : this.none();
  }

  protected override async handle(interaction: ButtonInteraction): Promise<void> {
    const challenge = parseDuelButton(interaction.customId);
    const tell = async (content: string): Promise<void> => { await interaction.reply({ content, flags: MessageFlags.Ephemeral, allowedMentions: { parse: [] } }); };
    if (!challenge || !interaction.inGuild() || !interaction.guild) { await tell("This challenge is no longer valid."); return; }
    const isOpponent = interaction.user.id === challenge.opponentId;
    // The challenger may take the challenge back; only the challenged member may accept it.
    if (!isOpponent && (challenge.accept || interaction.user.id !== challenge.challengerId)) {
      await tell(challenge.accept ? "Only the challenged member can accept." : "This challenge is not yours.");
      return;
    }
    if (expiresAt(challenge) <= Date.now()) {
      await interaction.update(duelCard("This challenge ended without an answer. Nothing moved.", PANEL_COLORS.warning));
      return;
    }
    if (!challenge.accept) {
      await interaction.update(duelCard(isOpponent ? `<@${challenge.opponentId}> declined the duel.` : `<@${challenge.challengerId}> took the challenge back.`, PANEL_COLORS.warning));
      return;
    }
    await interaction.deferUpdate();
    const followUp = async (content: string): Promise<void> => { await interaction.followUp({ content, flags: MessageFlags.Ephemeral, allowedMentions: { parse: [] } }); };
    const bank = interaction.client.dashboardBank;
    const challenger = await interaction.guild.members.fetch(challenge.challengerId).catch(() => null);
    if (!bank || !challenger) { await followUp(bank ? "The challenger has left the server." : "Duels are not set up on this bot."); return; }
    try {
      const result = await bank.duel(
        { userId: challenger.id, guildId: interaction.guild.id, username: challenger.user.username, roleIds: [...challenger.roles.cache.keys()] },
        { opponentId: challenge.opponentId, game: challenge.game, amount: challenge.amount, idempotencyKey: `duel-${challenge.id}` },
      );
      await interaction.editReply(duelOutcome(challenge, result));
    } catch (error: unknown) {
      if (error instanceof BankRefusedError) { await followUp(error.reason); return; }
      if (error instanceof BankUnavailableError && error.reason === "unsupported") { await followUp("The dashboard is too old for this. Ask staff to update it."); return; }
      scopedLogger(this.container.logger, "PLAYERS").warn("Unable to settle a /duel.", error);
      // Pressing Accept again is safe: the challenge's key makes the dashboard answer the same duel.
      await followUp("The bank did not answer. Check your bank on the dashboard; pressing Accept again will not pay twice." + requestReference(error));
    }
  }
}
