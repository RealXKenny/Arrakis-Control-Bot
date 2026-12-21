import { Command, container } from "@sapphire/framework";
import { SlashCommandBuilder, type AutocompleteInteraction, type ChatInputCommandInteraction } from "discord.js";

import { cachedLots, lotChoices } from "../../../modules/players/bank/bankCard.js";
import { runTradeCommand } from "../../../modules/players/trade/tradeActions.js";
import { createActorContext } from "../../../shared/actors/createActorContext.js";
import { withDeadline } from "../../../shared/async/withDeadline.js";
import { registerApplicationCommand } from "../../../support/commands/registerApplicationCommand.js";

const DESCRIPTION = "Trade Solaris and items with another player, held safely in both banks until you both agree.";
/** Autocomplete must answer within Discord's three seconds. */
const SUGGESTION_DEADLINE_MS = 2_500;

export const data = new SlashCommandBuilder()
  .setName("trade")
  .setDescription(DESCRIPTION)
  .addSubcommand((sub) => sub
    .setName("offer")
    .setDescription("Offer Solaris or an item from your bank and get a code for the other player.")
    .addStringOption((option) => option.setName("solaris").setDescription("How many Solaris you give, for example 25000.").setMaxLength(24))
    .addStringOption((option) => option.setName("item").setDescription("An item from your bank; start typing to pick one.").setAutocomplete(true).setMaxLength(100))
    .addIntegerOption((option) => option.setName("quantity").setDescription("How many of the item (default 1).").setMinValue(1).setMaxValue(1_000_000))
    .addUserOption((option) => option.setName("partner").setDescription("Send the code to this player in a DM.")))
  .addSubcommand((sub) => sub
    .setName("answer")
    .setDescription("Answer a trade code with what you give in return, then confirm.")
    .addStringOption((option) => option.setName("code").setDescription("The code the other player gave you.").setRequired(true).setMinLength(4).setMaxLength(16))
    .addStringOption((option) => option.setName("solaris").setDescription("How many Solaris you give, for example 25000.").setMaxLength(24))
    .addStringOption((option) => option.setName("item").setDescription("An item from your bank; start typing to pick one.").setAutocomplete(true).setMaxLength(100))
    .addIntegerOption((option) => option.setName("quantity").setDescription("How many of the item (default 1).").setMinValue(1).setMaxValue(1_000_000)))
  .addSubcommand((sub) => sub.setName("list").setDescription("See your recent trades and accept or cancel them."));

/** `/trade` (#68): player trades on the dashboard bank. The logic lives in `modules/players/trade/`. */
export function execute(interaction: ChatInputCommandInteraction): Promise<void> {
  return runTradeCommand(interaction, container.logger);
}

/** Suggests the member's own stored items, sharing `/bank`'s 30-second cache. */
export async function autocomplete(interaction: AutocompleteInteraction): Promise<void> {
  const bank = interaction.client.dashboardBank;
  const guildId = interaction.guildId ?? interaction.client.allowedGuildIds?.[0];
  if (!bank || !guildId) {
    await interaction.respond([]);
    return;
  }
  const actor = createActorContext(interaction, "trade");
  const member = { userId: actor.userId, guildId, username: actor.username, roleIds: actor.roleIds };
  const lots = await withDeadline(cachedLots(member.userId, async () => (await bank.view(member)).bank.lots), SUGGESTION_DEADLINE_MS).catch(() => []);
  await interaction.respond(lotChoices(lots, String(interaction.options.getFocused())));
}

class TradeCommand extends Command {
  public constructor(context: Command.LoaderContext, options: Command.Options) {
    super(context, { ...options, name: "trade", description: DESCRIPTION, preconditions: ["InteractionRateLimit"] });
  }

  public override registerApplicationCommands(registry: Command.Registry): void {
    registerApplicationCommand(registry, data);
  }

  public override chatInputRun(interaction: Command.ChatInputCommandInteraction): Promise<void> {
    return execute(interaction);
  }

  public override autocompleteRun(interaction: Command.AutocompleteInteraction): Promise<void> {
    return autocomplete(interaction);
  }
}

export { TradeCommand };
