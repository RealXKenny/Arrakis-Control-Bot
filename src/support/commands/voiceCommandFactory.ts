import { Command } from "@sapphire/framework";
import { ChannelType, MessageFlags, PermissionFlagsBits, SlashCommandBuilder, SlashCommandSubcommandBuilder, type ChatInputCommandInteraction } from "discord.js";
import { registerApplicationCommand } from "./registerApplicationCommand.js";
import { runVoiceInteraction } from "../../modules/voice/voiceInteractions.js";
import { VoiceUserError, type VoiceAction, type VoiceService } from "../../modules/voice/VoiceService.js";
import { VOICE_COMMANDS, type VoiceCommandAction } from "../../modules/voice/voiceCommands.js";
import { MAX_VOICE_TEMPLATES } from "../../infrastructure/database/voice/VoiceRepository.js";

/**
 * `/voice templates` (#102): staff add, change, remove or list squad room templates. The caller has already checked
 * Manage Server; the service validates the channel, name and limit again. Answers the private reply text.
 */
async function runTemplateAction(interaction: ChatInputCommandInteraction, service: VoiceService): Promise<string> {
  const guild = interaction.guild!;
  const action = interaction.options.getString("action", true);
  const channel = interaction.options.getChannel("channel");
  if (action === "list") {
    const templates = await service.templates(guild.id);
    if (!templates.length) return "There are no squad templates yet. Add one with `/voice templates action:Add or change`.";
    return [`**Squad templates** (${templates.length}/${MAX_VOICE_TEMPLATES})`, ...templates.map((template) => `- <#${template.join_channel_id}> · ${template.name} · ${template.user_limit} players`)].join("\n");
  }
  if (!channel) throw new VoiceUserError("Pick the template's voice channel with `channel`.");
  if (action === "remove") {
    return await service.removeTemplate(guild, channel.id)
      ? `Removed the squad template on <#${channel.id}>. Rooms already made from it stay until they're empty.`
      : `<#${channel.id}> isn't a squad template.`;
  }
  const name = interaction.options.getString("name");
  const players = interaction.options.getInteger("players");
  if (!name || players === null) throw new VoiceUserError("Give the template a `name` and a `players` limit.");
  const template = await service.saveTemplate(guild, channel.id, name, players);
  return `Members who join <#${template.join_channel_id}> now get their own **${template.name}** room for ${template.user_limit} players. It closes when everyone leaves.`;
}

export function voiceCommandDefinition(action: VoiceCommandAction) {
  const command = new SlashCommandSubcommandBuilder().setName(action).setDescription(VOICE_COMMANDS[action]);
  if (action === "setup") command
    .addChannelOption((option) => option.setName("join").setDescription("Voice channel members join to create a room").addChannelTypes(ChannelType.GuildVoice).setRequired(true))
    .addChannelOption((option) => option.setName("category").setDescription("Category for temporary rooms").addChannelTypes(ChannelType.GuildCategory).setRequired(true))
    .addChannelOption((option) => option.setName("panel").setDescription("Text channel for owner controls").addChannelTypes(ChannelType.GuildText).setRequired(true));
  if (action === "templates") command
    .addStringOption((option) => option.setName("action").setDescription("What to do with squad templates").setRequired(true)
      .addChoices({ name: "Add or change", value: "add" }, { name: "Remove", value: "remove" }, { name: "List", value: "list" }))
    .addChannelOption((option) => option.setName("channel").setDescription("Voice channel members join to get a room of this size").addChannelTypes(ChannelType.GuildVoice))
    .addStringOption((option) => option.setName("name").setDescription("Template name, such as Duo, Squad or Raid").setMinLength(1).setMaxLength(40))
    .addIntegerOption((option) => option.setName("players").setDescription("Player limit for rooms made from it").setMinValue(1).setMaxValue(99));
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

      if (["setup", "panel", "disable", "templates"].includes(action)) {
        if (!interaction.memberPermissions?.has(PermissionFlagsBits.ManageGuild)) throw new VoiceUserError("Manage Server permission is required for voice setup.");
        if (action === "templates") {
          await interaction.editReply(await runTemplateAction(interaction, service));
          return;
        }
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
