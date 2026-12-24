import { Command } from "@sapphire/framework";
import { MessageFlags, SlashCommandBuilder, type ChatInputCommandInteraction } from "discord.js";

import { parseSolarisAmount } from "../../../modules/players/bank/bankCard.js";
import { challengeMessage, closeWhenExpired, duelCard } from "../../../modules/players/duels/duelCard.js";
import { PANEL_COLORS } from "../../../shared/discord/panelStyle.js";
import { registerApplicationCommand } from "../../../support/commands/registerApplicationCommand.js";

const DESCRIPTION = "Challenge a member to a coin flip or dice throw for Solaris.";

export const data = new SlashCommandBuilder()
  .setName("duel")
  .setDescription(DESCRIPTION)
  .addUserOption((option) => option.setName("member").setDescription("Who you challenge.").setRequired(true))
  .addStringOption((option) => option.setName("amount").setDescription("Each player's stake in Solaris.").setRequired(true).setMaxLength(24))
  .addStringOption((option) => option.setName("game").setDescription("What to play (default coin flip).").addChoices({ name: "Coin flip", value: "coin" }, { name: "Dice", value: "dice" }));

/** `/duel` (#122): posts a challenge. No Solaris move until the other member accepts it. */
export async function execute(interaction: ChatInputCommandInteraction): Promise<void> {
  const refuse = (text: string): Promise<unknown> => {
    const card = duelCard(text, PANEL_COLORS.warning);
    return interaction.reply({ ...card, flags: card.flags | MessageFlags.Ephemeral });
  };
  const opponent = interaction.options.getUser("member", true);
  const amount = parseSolarisAmount(interaction.options.getString("amount", true));
  if (!interaction.client.dashboardBank) { await refuse("Duels are not set up on this bot (they need `DASHBOARD_URL` and `DASHBOARD_API_TOKEN`)."); return; }
  if (!interaction.inGuild()) { await refuse("Duels happen in a server channel."); return; }
  if (opponent.bot) { await refuse("Bots have no bank."); return; }
  if (opponent.id === interaction.user.id) { await refuse("You cannot duel yourself."); return; }
  if (!amount || amount.length > 14) { await refuse("Type a whole number of Solaris, for example `500`."); return; }
  const game = interaction.options.getString("game") === "dice" ? "dice" : "coin";
  const challenge = { challengerId: interaction.user.id, opponentId: opponent.id, game, amount, id: interaction.id } as const;
  await interaction.reply(challengeMessage(challenge));
  closeWhenExpired(challenge, interaction);
}

class DuelCommand extends Command {
  public constructor(context: Command.LoaderContext, options: Command.Options) {
    super(context, { ...options, name: "duel", description: DESCRIPTION, preconditions: ["InteractionRateLimit"] });
  }

  public override registerApplicationCommands(registry: Command.Registry): void {
    registerApplicationCommand(registry, data);
  }

  public override chatInputRun(interaction: Command.ChatInputCommandInteraction): Promise<void> {
    return execute(interaction);
  }
}

export { DuelCommand };
