import { Command, container } from "@sapphire/framework";
import { InteractionContextType, MessageFlags, PermissionFlagsBits, SlashCommandBuilder, escapeMarkdown, type AutocompleteInteraction, type ChatInputCommandInteraction, type Role } from "discord.js";

import { scopedLogger } from "../../../client/logger.js";
import { GUILD_ROLES_MIN_MEMBERS_LIMIT } from "../../../infrastructure/config/guildRoles.js";
import { runFactionRolesAction, type FactionRolesAction } from "../../../modules/community/faction-roles/factionRolesAdmin.js";
import { runGuildRolesAction, type GuildRolesAction } from "../../../modules/community/guild-roles/guildRolesAdmin.js";
import { describeCatalog, normalizeDescription, normalizeEmoji, refuseCapacity, refuseRole, MAX_DESCRIPTION_LENGTH } from "../../../modules/community/roles/roleAdmin.js";
import { MAX_CATEGORY_LENGTH, normalizeCategory } from "../../../modules/community/roles/roleCatalog.js";
import { ensureRolePanel } from "../../../modules/community/roles/rolePanel.js";
import { DEFAULT_CATEGORIES } from "../../../modules/community/roles/selfAssignableRoles.js";
import { resolveActingMember } from "../../../support/access/staffAccess.js";
import { registerApplicationCommand } from "../../../support/commands/registerApplicationCommand.js";

const DESCRIPTION = "Choose which roles members can pick on the role panel.";

const data = new SlashCommandBuilder()
  .setName("roles")
  .setDescription(DESCRIPTION)
  .setContexts(InteractionContextType.Guild)
  .setDefaultMemberPermissions(PermissionFlagsBits.ManageRoles)
  .addSubcommand((command) => command
    .setName("add")
    .setDescription("Put a role on the role panel, or change its group, emoji or description.")
    .addRoleOption((option) => option.setName("role").setDescription("The role members can pick.").setRequired(true))
    .addStringOption((option) => option.setName("group").setDescription("The panel group, such as Playstyle, Factions or Notifications.").setRequired(true).setMaxLength(MAX_CATEGORY_LENGTH).setAutocomplete(true))
    .addStringOption((option) => option.setName("emoji").setDescription("One emoji shown beside the role.").setMaxLength(64))
    .addStringOption((option) => option.setName("description").setDescription("A short line under the role in the menu.").setMaxLength(MAX_DESCRIPTION_LENGTH))
    .addIntegerOption((option) => option.setName("min-level").setDescription("Community level needed to pick it.").setMinValue(0).setMaxValue(500)))
  .addSubcommand((command) => command
    .setName("remove")
    .setDescription("Take a role off the role panel. Members keep it until they change their roles.")
    .addRoleOption((option) => option.setName("role").setDescription("The role to take off the panel.").setRequired(true)))
  .addSubcommand((command) => command.setName("list").setDescription("See every role on the role panel and any that can't be shown."))
  .addSubcommand((command) => command.setName("refresh").setDescription("Rebuild the role panel post now."))
  .addSubcommand((command) => command
    .setName("guilds")
    .setDescription("Give linked members a role for their in-game guild, or turn that off.")
    .addStringOption((option) => option.setName("action").setDescription("What to do.").setRequired(true).addChoices(
      { name: "Show status", value: "status" },
      { name: "Turn on", value: "on" },
      { name: "Turn off and delete the roles", value: "off" },
      { name: "Update now", value: "sync" },
    ))
    .addIntegerOption((option) => option.setName("min-members").setDescription("Smallest in-game guild that gets a role.").setMinValue(1).setMaxValue(GUILD_ROLES_MIN_MEMBERS_LIMIT)))
  .addSubcommand((command) => command
    .setName("factions")
    .setDescription("Give linked members an Atreides or Harkonnen role from their reputation, or turn that off.")
    .addStringOption((option) => option.setName("action").setDescription("What to do.").setRequired(true).addChoices(
      { name: "Show status", value: "status" },
      { name: "Turn on", value: "on" },
      { name: "Turn off and delete the roles", value: "off" },
      { name: "Update now", value: "sync" },
    )));

async function reply(interaction: ChatInputCommandInteraction, content: string): Promise<void> {
  await interaction.editReply({ content, allowedMentions: { parse: [] } });
}

async function execute(interaction: ChatInputCommandInteraction): Promise<void> {
  if (interaction.options.getSubcommand(false) === "guilds") {
    await executeGuildRoles(interaction);
    return;
  }
  if (interaction.options.getSubcommand(false) === "factions") {
    await executeFactionRoles(interaction);
    return;
  }
  const service = interaction.client.selfRoles;
  if (!service || !interaction.inGuild() || !interaction.guild) {
    await interaction.reply({ content: "The role panel can only be managed inside a server.", flags: MessageFlags.Ephemeral, allowedMentions: { parse: [] } });
    return;
  }
  // Discord's default permission can be changed by server admins, so Manage Roles is checked again here.
  if (!interaction.memberPermissions.has(PermissionFlagsBits.ManageRoles)) {
    await interaction.reply({ content: "You need the Manage Roles permission to change the role panel.", flags: MessageFlags.Ephemeral, allowedMentions: { parse: [] } });
    return;
  }
  const actor = await resolveActingMember(interaction);
  await interaction.deferReply({ flags: MessageFlags.Ephemeral });
  const guild = interaction.guild;
  const subcommand = interaction.options.getSubcommand();
  const panelNote = interaction.client.discordRolePanelChannelId ? " The panel updates in a few seconds." : " Set `ROLE_PANEL_CHANNEL_ID` to post the panel.";

  if (subcommand === "list") {
    await reply(interaction, describeCatalog(await service.catalog(guild)));
    return;
  }

  if (subcommand === "refresh") {
    if (!interaction.client.discordRolePanelChannelId) {
      await reply(interaction, "There's no role panel channel. Set `ROLE_PANEL_CHANNEL_ID` first.");
      return;
    }
    await ensureRolePanel(interaction.client, interaction.client.discordRolePanelChannelId);
    await reply(interaction, `The role panel in <#${interaction.client.discordRolePanelChannelId}> is up to date.`);
    return;
  }

  if (!service.persistent) {
    await reply(interaction, "Changing the role panel from Discord needs the bot's database, which isn't set up here. Use the `ROLE_*_ID` settings instead.");
    return;
  }

  const role = interaction.options.getRole("role", true) as Role;
  if (subcommand === "remove") {
    const result = await service.remove(guild.id, role.id);
    await reply(interaction, result === "not-found" ? `${role.toString()} isn't on the role panel.` : `${role.toString()} is off the role panel.${panelNote}`);
    return;
  }

  const category = normalizeCategory(interaction.options.getString("group", true));
  if (!category) {
    await reply(interaction, `Give the group a name of up to ${MAX_CATEGORY_LENGTH} characters.`);
    return;
  }
  const emoji = normalizeEmoji(interaction.options.getString("emoji"));
  if (emoji === undefined) {
    await reply(interaction, "Use a single emoji, such as ⚔️, or one of this server's emoji.");
    return;
  }
  const me = guild.members.me ?? await guild.members.fetchMe();
  if (!actor) {
    await reply(interaction, "I couldn't check your roles. Try again in a moment.");
    return;
  }
  const refusal = refuseRole(role, guild, actor, me.roles.highest.position) ?? refuseCapacity(await service.catalog(guild), category, role.id);
  if (refusal) {
    await reply(interaction, refusal);
    return;
  }
  await service.add(guild.id, { roleId: role.id, category, emoji, description: normalizeDescription(interaction.options.getString("description")), minLevel: interaction.options.getInteger("min-level") ?? 0 });
  await reply(interaction, `${role.toString()} is on the role panel under **${escapeMarkdown(category)}**.${panelNote}`);
}

/** `/roles guilds` (#70): in-game guild roles. Manage Roles is checked here at execution, as for the rest of `/roles`. */
async function executeGuildRoles(interaction: ChatInputCommandInteraction): Promise<void> {
  if (!interaction.inGuild() || !interaction.guild || !interaction.client.allowedGuildIds.includes(interaction.guild.id)) {
    await interaction.reply({ content: "Guild roles can only be managed inside the community server.", flags: MessageFlags.Ephemeral, allowedMentions: { parse: [] } });
    return;
  }
  if (!interaction.memberPermissions.has(PermissionFlagsBits.ManageRoles)) {
    await interaction.reply({ content: "You need the Manage Roles permission to change guild roles.", flags: MessageFlags.Ephemeral, allowedMentions: { parse: [] } });
    return;
  }
  await interaction.deferReply({ flags: MessageFlags.Ephemeral });
  const action = interaction.options.getString("action", true) as GuildRolesAction;
  try {
    await reply(interaction, await runGuildRolesAction(interaction.client.guildRoles, interaction.guild, interaction.user.id, action, interaction.options.getInteger("min-members")));
  } catch (error: unknown) {
    scopedLogger(container.logger, "ROLES").warn("Unable to change guild roles.", error);
    await reply(interaction, "Guild roles couldn't be changed right now. Try again shortly.");
  }
}

/** `/roles factions` (#71): Atreides and Harkonnen roles. Manage Roles is checked here at execution, as for the rest of `/roles`. */
async function executeFactionRoles(interaction: ChatInputCommandInteraction): Promise<void> {
  if (!interaction.inGuild() || !interaction.guild || !interaction.client.allowedGuildIds.includes(interaction.guild.id)) {
    await interaction.reply({ content: "Faction roles can only be managed inside the community server.", flags: MessageFlags.Ephemeral, allowedMentions: { parse: [] } });
    return;
  }
  if (!interaction.memberPermissions.has(PermissionFlagsBits.ManageRoles)) {
    await interaction.reply({ content: "You need the Manage Roles permission to change faction roles.", flags: MessageFlags.Ephemeral, allowedMentions: { parse: [] } });
    return;
  }
  await interaction.deferReply({ flags: MessageFlags.Ephemeral });
  const action = interaction.options.getString("action", true) as FactionRolesAction;
  try {
    await reply(interaction, await runFactionRolesAction(interaction.client.factionRoles, interaction.guild, interaction.user.id, action));
  } catch (error: unknown) {
    scopedLogger(container.logger, "ROLES").warn("Unable to change faction roles.", error);
    await reply(interaction, "Faction roles couldn't be changed right now. Try again shortly.");
  }
}

async function autocomplete(interaction: AutocompleteInteraction): Promise<void> {
  const typed = String(interaction.options.getFocused() ?? "").trim().toLowerCase();
  const entries = interaction.guildId && interaction.client.selfRoles ? await interaction.client.selfRoles.entries(interaction.guildId).catch(() => []) : [];
  const names = [...new Set([...DEFAULT_CATEGORIES, ...entries.map((entry) => entry.category)])];
  await interaction.respond(names.filter((name) => !typed || name.toLowerCase().includes(typed)).slice(0, 25).map((name) => ({ name, value: name })));
}

class RolesCommand extends Command {
  public constructor(context: Command.LoaderContext, options: Command.Options) {
    super(context, { ...options, name: "roles", description: DESCRIPTION, preconditions: ["InteractionRateLimit"] });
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

export { RolesCommand, autocomplete, data, execute };
