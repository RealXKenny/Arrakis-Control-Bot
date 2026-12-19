import { Command } from "@sapphire/framework";
import { InteractionContextType, MessageFlags, PermissionFlagsBits, SlashCommandBuilder, type AutocompleteInteraction, type ChatInputCommandInteraction, type Role } from "discord.js";

import { LfgLimitError } from "../../../modules/community/lfg/LfgService.js";
import { LFG_ACTIVITIES } from "../../../modules/community/lfg/lfgPanel.js";
import { DEFAULT_OPEN_MINUTES, LFG_DURATIONS, templateChoices, type EffectiveLfgTemplate } from "../../../modules/community/lfg/lfgTemplates.js";
import { registerApplicationCommand } from "../../../support/commands/registerApplicationCommand.js";

const DESCRIPTION = "Find a group for a dungeon, PvP or a Deep Desert trip.";
const DURATIONS = LFG_DURATIONS;
const DEFAULT_MINUTES = DEFAULT_OPEN_MINUTES;

const data = new SlashCommandBuilder()
  .setName("lfg")
  .setDescription(DESCRIPTION)
  .setContexts(InteractionContextType.Guild)
  .addStringOption((option) => option.setName("template").setDescription("A ready-made group; anything you also fill in replaces its value.").setAutocomplete(true).setMaxLength(100))
  // Dev note: `activity` and `spots` were required before templates (#103). They are optional now so a template can
  // fill them; a post with neither a template nor these two is refused in `execute`.
  .addStringOption((option) => option.setName("activity").setDescription("What the group is for (or pick a template).")
    .addChoices(...LFG_ACTIVITIES.map((activity) => ({ name: activity.label, value: activity.value }))))
  .addIntegerOption((option) => option.setName("spots").setDescription("Group size, you included (2 to 20).").setMinValue(2).setMaxValue(20))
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

/**
 * `/lfg` (#51): posts a group in this channel. Anyone in the server can post; the post is public. With `template`
 * (#103) the template fills in the activity, size, title, note and time; any of those typed as well replace its value.
 */
async function execute(interaction: ChatInputCommandInteraction): Promise<void> {
  const service = interaction.client.lfg;
  const private_ = (content: string): Promise<unknown> => interaction.reply({ content, flags: MessageFlags.Ephemeral, allowedMentions: { parse: [] } });
  if (!interaction.inGuild() || !interaction.guildId || !interaction.channelId) { await private_("Group posts can only be made inside a server."); return; }
  if (!service) { await private_("Group posts need the bot's database, which isn't set up here."); return; }

  const templateValue = interaction.options.getString("template");
  let template: EffectiveLfgTemplate | null = null;
  if (templateValue) {
    try {
      template = await interaction.client.lfgTemplates?.find(interaction.guildId, templateValue) ?? null;
    } catch {
      await private_("Templates can't be read right now. Fill in activity and spots, or try again in a moment.");
      return;
    }
    if (!template) { await private_("That template doesn't exist here any more. Pick one from the list, or fill in activity and spots."); return; }
  }
  const activity = interaction.options.getString("activity") ?? template?.activity;
  if (!activity) { await private_("Pick an `activity` and `spots`, or a `template`."); return; }
  const known = LFG_ACTIVITIES.find((entry) => entry.value === activity);
  if (!known) { await private_("Unknown activity. Refresh Discord's command list and try again."); return; }
  const spots = interaction.options.getInteger("spots") ?? template?.spots;
  if (spots === undefined) { await private_("Pick an `activity` and `spots`, or a `template`."); return; }
  if (!Number.isInteger(spots) || spots < 2 || spots > 20) { await private_("A group has 2 to 20 spots, you included."); return; }
  const minutes = interaction.options.getInteger("open-for") ?? template?.openMinutes ?? DEFAULT_MINUTES;
  if (!DURATIONS.some((duration) => duration.value === minutes)) { await private_("Pick one of the listed times."); return; }
  const role = interaction.options.getRole("ping");
  if (role) {
    const refusal = pingRefusal({ id: role.id, managed: Boolean(role.managed), mentionable: Boolean(role.mentionable) }, interaction.guildId, interaction.memberPermissions.has(PermissionFlagsBits.MentionEveryone));
    if (refusal) { await private_(refusal); return; }
  }
  const title = interaction.options.getString("title")?.trim().slice(0, 100) || template?.title || template?.name || known.label;
  const note = interaction.options.getString("note")?.trim().slice(0, 300) || template?.note || null;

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

/** Template choices for `/lfg template:` (#103). Answers with an empty list when templates aren't available. */
async function autocomplete(interaction: AutocompleteInteraction): Promise<void> {
  const service = interaction.client.lfgTemplates;
  if (!service || !interaction.guildId) { await interaction.respond([]); return; }
  const focused = interaction.options.getFocused(true);
  if (focused.name !== "template") { await interaction.respond([]); return; }
  try {
    await interaction.respond(templateChoices(await service.list(interaction.guildId), String(focused.value ?? "")));
  } catch {
    // A database hiccup must not leave Discord's choice list spinning; members can still fill in activity and spots.
    await interaction.respond([]).catch(() => undefined);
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

  public override autocompleteRun(interaction: Command.AutocompleteInteraction): Promise<void> {
    return autocomplete(interaction);
  }
}

export { LfgCommand, autocomplete, data, execute, pingRefusal };
