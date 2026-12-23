import { Command } from "@sapphire/framework";
import { ChannelType, InteractionContextType, MessageFlags, PermissionFlagsBits, SlashCommandBuilder, type ChatInputCommandInteraction } from "discord.js";

import { registerApplicationCommand } from "../../../support/commands/registerApplicationCommand.js";

const DESCRIPTION = "Ask an experienced player for help in a thread.";

const data = new SlashCommandBuilder()
  .setName("mentor")
  .setDescription(DESCRIPTION)
  .setContexts(InteractionContextType.Guild)
  .addStringOption((option) => option.setName("question").setDescription("What you want help with.").setRequired(true).setMaxLength(1000));

/** `/mentor` (b165): one thread per question, with the mentor role pinged when `MENTOR_ROLE_ID` is set. */
async function execute(interaction: ChatInputCommandInteraction): Promise<void> {
  await interaction.deferReply({ flags: MessageFlags.Ephemeral });
  const reply = async (content: string): Promise<void> => { await interaction.editReply({ content, allowedMentions: { parse: [] } }); };
  const channel = interaction.channel;
  if (channel?.type !== ChannelType.GuildText || !interaction.appPermissions?.has([PermissionFlagsBits.CreatePublicThreads, PermissionFlagsBits.SendMessagesInThreads])) {
    return reply("Use this in a text channel where I can create threads.");
  }
  const question = interaction.options.getString("question", true).trim();
  if (!question) return reply("Tell me what you want help with.");
  const role = process.env.MENTOR_ROLE_ID?.trim() ?? "";
  const roleId = /^\d{17,20}$/.test(role) ? role : null;
  try {
    const thread = await channel.threads.create({ name: `Mentor: ${question}`.slice(0, 100), autoArchiveDuration: 1440, reason: `Mentor question from ${interaction.user.id}` });
    await thread.send({
      content: `${roleId ? `<@&${roleId}> ` : ""}<@${interaction.user.id}> asks:\n${question}`,
      allowedMentions: { users: [interaction.user.id], roles: roleId ? [roleId] : [] },
    });
    return reply(`Your thread is ready: <#${thread.id}>`);
  } catch (error: unknown) {
    interaction.client.logger.warn("Unable to open a mentor thread.", error);
    return reply("I couldn't create the thread just now. Try again shortly.");
  }
}

class MentorCommand extends Command {
  public constructor(context: Command.LoaderContext, options: Command.Options) {
    super(context, { ...options, name: "mentor", description: DESCRIPTION, preconditions: ["InteractionRateLimit"] });
  }

  public override registerApplicationCommands(registry: Command.Registry): void {
    registerApplicationCommand(registry, data);
  }

  public override chatInputRun(interaction: Command.ChatInputCommandInteraction): Promise<void> {
    return execute(interaction);
  }
}

export { MentorCommand, data, execute };
