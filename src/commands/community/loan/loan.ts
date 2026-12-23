import { Command } from "@sapphire/framework";
import { SlashCommandBuilder, type ChatInputCommandInteraction, type SlashCommandSubcommandBuilder } from "discord.js";

import { runClubCommand } from "../../../modules/community/clubs/runClubCommand.js";
import { registerApplicationCommand } from "../../../support/commands/registerApplicationCommand.js";

const DESCRIPTION = "Record a Solari loan between members.";
const byId = (name: string, description: string, from: string) => (sub: SlashCommandSubcommandBuilder) => sub
  .setName(name)
  .setDescription(description)
  .addStringOption((option) => option.setName("id").setDescription(from).setRequired(true).setMaxLength(8));

const data = new SlashCommandBuilder()
  .setName("loan")
  .setDescription(DESCRIPTION)
  .addSubcommand((sub) => sub.setName("list").setDescription("See your loans."))
  .addSubcommand((sub) => sub
    .setName("offer")
    .setDescription("Offer a loan to a member.")
    .addUserOption((option) => option.setName("member").setDescription("Who is borrowing.").setRequired(true))
    .addIntegerOption((option) => option.setName("amount").setDescription("How much Solari.").setRequired(true).setMinValue(1).setMaxValue(1_000_000_000))
    .addStringOption((option) => option.setName("due").setDescription("Due date, such as 2027-01-31.").setMaxLength(10)))
  .addSubcommand(byId("accept", "Accept a loan offered to you.", "The ID from the list."))
  .addSubcommand(byId("decline", "Decline a loan offered to you.", "The ID from the list."))
  .addSubcommand((sub) => byId("repaid", "Record a repayment you received.", "The ID from the list.")(sub)
    .addIntegerOption((option) => option.setName("amount").setDescription("How much Solari.").setRequired(true).setMinValue(1).setMaxValue(1_000_000_000)));

function execute(interaction: ChatInputCommandInteraction): Promise<void> {
  const { options } = interaction;
  const action = options.getSubcommand();
  const id = (): string => options.getString("id", true).trim().toLowerCase();
  let input: Record<string, unknown> = { action: "list" };
  if (action === "offer") {
    const member = options.getUser("member", true);
    const due = options.getString("due")?.trim();
    input = { action, borrowerId: member.id, borrowerName: member.username.slice(0, 60), amount: options.getInteger("amount", true), ...(due ? { due } : {}) };
  } else if (action === "repaid") input = { action, id: id(), amount: options.getInteger("amount", true) };
  else if (action !== "list") input = { action, id: id() };
  return runClubCommand(interaction, { tool: "loans", input });
}

class LoanCommand extends Command {
  public constructor(context: Command.LoaderContext, options: Command.Options) {
    super(context, { ...options, name: "loan", description: DESCRIPTION, preconditions: ["InteractionRateLimit"] });
  }

  public override registerApplicationCommands(registry: Command.Registry): void {
    registerApplicationCommand(registry, data);
  }

  public override chatInputRun(interaction: Command.ChatInputCommandInteraction): Promise<void> {
    return execute(interaction);
  }
}

export { LoanCommand, data, execute };
