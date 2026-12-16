import { Command } from "@sapphire/framework";
import { InteractionContextType, MessageFlags, PermissionFlagsBits, SlashCommandBuilder, type ChatInputCommandInteraction, type Role } from "discord.js";

import { LfgLimitError } from "../../../modules/community/lfg/LfgService.js";
import { LFG_ACTIVITIES } from "../../../modules/community/lfg/lfgPanel.js";
import { registerApplicationCommand } from "../../../support/commands/registerApplicationCommand.js";

const DESCRIPTION = "Find a group for a dungeon, PvP or a Deep Desert trip.";
/** How long a post stays open, in minutes. */
const DURATIONS = [
  { name: "30 minutes", value: 30 },
  { name: "1 hour", value: 60 },
  { name: "2 hours", value: 120 },
  { name: "4 hours", value: 240 },
  { name: "8 hours", value: 480 },
  { name: "1 day", value: 1_440 },
] as const;
const DEFAULT_MINUTES = 120;

const data = new SlashCommandBuilder()
  .setName("lfg")
  .setDescription(DESCRIPTION)
  .setContexts(InteractionContextType.Guild)
  .addStringOption((option) => option.setName("activity").setDescription("What the group is for.").setRequired(true)
    .addChoices(...LFG_ACTIVITIES.map((activity) => ({ name: activity.label, value: activity.value }))))
  .addIntegerOption((option) => option.setName("spots").setDescription("Group size, you included (2 to 20).").setRequired(true).setMinValue(2).setMaxValue(20))
  .addStringOption((option) => option.setName("title").setDescription("A short line, such as the dungeon or the meeting point.").setMaxLength(100))
  .addRoleOption((option) => option.setName("ping").setDescription("A role to ping, such as a dungeon or PvP role."))
  .addIntegerOption((option) => option.setName("open-for").setDescription("How long the post takes members (default 2 hours).").addChoices(...DURATIONS))
  .addStringOption((option) => option.setName("note").setDescription("Anything else the group should know, such as gear or voice channel.").setMaxLength(300));

/**
 * Whether a member may ping this role. Never @everyone or a bot's managed role; other roles only when the role is set
 * as mentionable in Discord or the member may mention every role anyway. The bot sends the ping, so this keeps members
 * from using it to ping roles they couldn't ping themselves.
 */
function pingRefusal(role: Pick<Role, "id" | "managed" | "mentionable">, guildId: string, canMentionEveryone: boolean): string | null {
  if (role.id === guildId) return "You can't ping @everyone with a group post.";
  if (role.managed) return "That role belongs to a bot or integration and can't be pinged.";
  if (!role.mentionable && !canMentionEveryone) return "That role can't be pinged by members. Pick a role that allows mentions, or leave ping empty.";
  return null;
}

/** `/lfg` (#51): posts a group in this channel. Anyone in the server can post; the post is public. */
async function execute(interaction: ChatInputCommandInteraction): Promise<void> {
  const service = interaction.client.lfg;
  const private_ = (content: string): Promise<unknown> => interaction.reply({ content, flags: MessageFlags.Ephemeral, allowedMentions: { parse: [] } });
  if (!interaction.inGuild() || !interaction.guildId || !interaction.channelId) { await private_("Group posts can only be made inside a server."); return; }
  if (!service) { await private_("Group posts need the bot's database, which isn't set up here."); return; }

  const activity = interaction.options.getString("activity", true);
  const known = LFG_ACTIVITIES.find((entry) => entry.value === activity);
  if (!known) { await private_("Unknown activity. Refresh Discord's command list and try again."); return; }
  const spots = interaction.options.getInteger("spots", true);
  if (!Number.isInteger(spots) || spots < 2 || spots > 20) { await private_("A group has 2 to 20 spots, you included."); return; }
  const minutes = interaction.options.getInteger("open-for") ?? DEFAULT_MINUTES;
  if (!DURATIONS.some((duration) => duration.value === minutes)) { await private_("Pick one of the listed times."); return; }
  const role = interaction.options.getRole("ping");
  if (role) {
    const refusal = pingRefusal({ id: role.id, managed: Boolean(role.managed), mentionable: Boolean(role.mentionable) }, interaction.guildId, interaction.memberPermissions.has(PermissionFlagsBits.MentionEveryone));
    if (refusal) { await private_(refusal); return; }
  }
  const title = interaction.options.getString("title")?.trim().slice(0, 100) || known.label;
  const note = interaction.options.getString("note")?.trim().slice(0, 300) || null;

  await interaction.deferReply({ flags: MessageFlags.Ephemeral });
  try {
    const post = await service.create({
      guildId: interaction.guildId,
      channelId: interaction.channelId,
      hostId: interaction.user.id,
      activity,
      title,
      note,
      spots,
      roleId: role?.id ?? null,
      closesAt: new Date(Date.now() + minutes * 60_000),
    });
    await interaction.editReply({ content: `Your group is posted (#${post.id}). It closes when full or after the time you picked; press Close on it to end it early.`, allowedMentions: { parse: [] } });
  } catch (error: unknown) {
    const message = error instanceof LfgLimitError ? error.message : "The group could not be posted. Check that I can send messages here and try again.";
    await interaction.editReply({ content: message, allowedMentions: { parse: [] } });
  }
}

class LfgCommand extends Command {
  public constructor(context: Command.LoaderContext, options: Command.Options) {
    super(context, { ...options, name: "lfg", description: DESCRIPTION, preconditions: ["InteractionRateLimit"] });
  }

  public override registerApplicationCommands(registry: Command.Registry): void {
    registerApplicationCommand(registry, data);
  }

  public override chatInputRun(interaction: Command.ChatInputCommandInteraction): Promise<void> {
    return execute(interaction);
  }
}

export { LfgCommand, data, execute, pingRefusal };
