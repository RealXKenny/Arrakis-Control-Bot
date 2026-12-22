import { Command } from "@sapphire/framework";
import { InteractionContextType, MessageFlags, SlashCommandBuilder, type ChatInputCommandInteraction } from "discord.js";

import { hasStaffRole, resolveActingMember } from "../../../support/access/staffAccess.js";
import { registerApplicationCommand } from "../../../support/commands/registerApplicationCommand.js";

const DESCRIPTION = "Staff: celebrate a member in this channel.";

const data = new SlashCommandBuilder()
  .setName("spotlight")
  .setDescription(DESCRIPTION)
  .setContexts(InteractionContextType.Guild)
  .addUserOption((option) => option.setName("member").setDescription("Who to celebrate.").setRequired(true))
  .addStringOption((option) => option.setName("reason").setDescription("What they did.").setRequired(true).setMaxLength(1000));

/** `/spotlight` (#192): a public thank-you. It pings only the person it is about, whatever the reason says. */
async function execute(interaction: ChatInputCommandInteraction): Promise<void> {
  const refuse = async (content: string): Promise<void> => { await interaction.reply({ content, flags: MessageFlags.Ephemeral }); };
  if (!hasStaffRole(await resolveActingMember(interaction))) return refuse("You need a configured staff role to use this command.");
  const member = interaction.options.getUser("member", true);
  if (member.bot) return refuse("The spotlight is for members, not bots.");
  const reason = interaction.options.getString("reason", true).trim();
  await interaction.reply({ content: `🌟 **Member spotlight: <@${member.id}>**\n${reason}`, allowedMentions: { users: [member.id] } });
}

class SpotlightCommand extends Command {
  public constructor(context: Command.LoaderContext, options: Command.Options) {
    super(context, { ...options, name: "spotlight", description: DESCRIPTION, preconditions: ["InteractionRateLimit"] });
  }

  public override registerApplicationCommands(registry: Command.Registry): void {
    registerApplicationCommand(registry, data);
  }

  public override chatInputRun(interaction: Command.ChatInputCommandInteraction): Promise<void> {
    return execute(interaction);
  }
}

export { SpotlightCommand, data, execute };
