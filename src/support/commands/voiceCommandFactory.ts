import { Command } from "@sapphire/framework";
import { ChannelType, MessageFlags, PermissionFlagsBits, SlashCommandBuilder, SlashCommandSubcommandBuilder } from "discord.js";
import { registerApplicationCommand } from "./registerApplicationCommand.js";
import { runVoiceInteraction } from "../../modules/voice/voiceInteractions.js";
import { VoiceUserError, type VoiceAction } from "../../modules/voice/VoiceService.js";
import { VOICE_COMMANDS, type VoiceCommandAction } from "../../modules/voice/voiceCommands.js";

export function voiceCommandDefinition(action: VoiceCommandAction) {
  const command = new SlashCommandSubcommandBuilder().setName(action).setDescription(VOICE_COMMANDS[action]);
  if (action === "setup") command
    .addChannelOption((option) => option.setName("join").setDescription("Voice channel members join to create a room").addChannelTypes(ChannelType.GuildVoice).setRequired(true))
    .addChannelOption((option) => option.setName("category").setDescription("Category for temporary rooms").addChannelTypes(ChannelType.GuildCategory).setRequired(true))
    .addChannelOption((option) => option.setName("panel").setDescription("Text channel for owner controls").addChannelTypes(ChannelType.GuildText).setRequired(true));
  if (action === "rename") command.addStringOption((option) => option.setName("name").setDescription("New room name").setMinLength(1).setMaxLength(100).setRequired(true));
  if (action === "limit") command.addIntegerOption((option) => option.setName("users").setDescription("0 for unlimited; maximum 99").setMinValue(0).setMaxValue(99).setRequired(true));
  if (["permit", "reject", "kick"].includes(action)) command.addUserOption((option) => option.setName("member").setDescription("Member to manage").setRequired(true));
  return command;
}
function voiceGroupDefinition() {
  const command = new SlashCommandBuilder().setName("voice").setDescription("Create and manage temporary voice rooms.");
  for (const action of Object.keys(VOICE_COMMANDS) as VoiceCommandAction[]) command.addSubcommand(voiceCommandDefinition(action));
  return command;
}
export function createVoiceCommand() { return class VoiceCommand extends Command {
  public constructor(context: Command.LoaderContext, options: Command.Options) {
    super(context, { ...options, name: "voice", description: "Create and manage temporary voice rooms.", preconditions: ["InteractionRateLimit"] });
  }

  public override registerApplicationCommands(registry: Command.Registry): void {
    registerApplicationCommand(registry, voiceGroupDefinition());
  }

  public override async chatInputRun(interaction: Command.ChatInputCommandInteraction): Promise<void> {
    const action = interaction.options.getSubcommand(true) as VoiceCommandAction;
    await interaction.deferReply({ flags: MessageFlags.Ephemeral });
    await runVoiceInteraction(interaction, async (service) => {

      if (["setup", "panel", "disable"].includes(action)) {
        if (!interaction.memberPermissions?.has(PermissionFlagsBits.ManageGuild)) throw new VoiceUserError("Manage Server permission is required for voice setup.");
        if (action === "setup") {
          await service.setup(interaction.guild!, interaction.options.getChannel("join", true).id, interaction.options.getChannel("category", true).id, interaction.options.getChannel("panel", true).id);
        } else if (action === "panel") await service.panel(interaction.guild!);
        else await service.disable(interaction.guildId!);
        await interaction.editReply(action === "disable" ? "New voice-room creation is disabled. Existing rooms and owner controls remain active until the rooms are empty." : "Voice-room configuration and control panel are ready.");
        return;
      }
      const value = action === "rename" ? interaction.options.getString("name", true)
        : action === "limit" ? String(interaction.options.getInteger("users", true))
          : ["permit", "reject", "kick"].includes(action) ? interaction.options.getUser("member", true).id : undefined;
      await service.control(interaction.guild!, interaction.user.id, action as VoiceAction, value);
      await interaction.editReply(action === "delete" ? "Your voice room was deleted." : "Your voice room was updated.");
    });
  }
}
}
