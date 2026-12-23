import { Command } from "@sapphire/framework";
import { SlashCommandBuilder } from "discord.js";

import { runGiftCommand } from "../../../modules/community/gifts/giftActions.js";
import { registerApplicationCommand } from "../../../support/commands/registerApplicationCommand.js";

const DESCRIPTION = "Join a holiday gift exchange and find out who you are giving to.";

export const data = new SlashCommandBuilder()
  .setName("gifts")
  .setDescription(DESCRIPTION)
  .addSubcommand((sub) => sub
    .setName("join")
    .setDescription("Join the exchange, or change your wishlist.")
    .addStringOption((option) => option.setName("wishlist").setDescription("What you would like to receive.").setMaxLength(300)))
  .addSubcommand((sub) => sub.setName("leave").setDescription("Leave the exchange before the draw."))
  .addSubcommand((sub) => sub.setName("status").setDescription("See whether you joined, and who you are giving to."))
  .addSubcommand((sub) => sub.setName("draw").setDescription("Staff: match everyone and send each member their person."))
  .addSubcommand((sub) => sub.setName("reset").setDescription("Staff: clear the exchange to start a new one."));

/** `/gifts` (b238): a secret gift exchange. The flow lives in `modules/community/gifts/giftActions.ts`. */
class GiftsCommand extends Command {
  public constructor(context: Command.LoaderContext, options: Command.Options) {
    super(context, { ...options, name: "gifts", description: DESCRIPTION, preconditions: ["InteractionRateLimit"] });
  }

  public override registerApplicationCommands(registry: Command.Registry): void {
    registerApplicationCommand(registry, data);
  }

  public override chatInputRun(interaction: Command.ChatInputCommandInteraction): Promise<void> {
    return runGiftCommand(interaction);
  }
}

export { GiftsCommand };
