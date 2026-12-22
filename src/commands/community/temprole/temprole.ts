import { Command } from "@sapphire/framework";
import { InteractionContextType, MessageFlags, SlashCommandBuilder, type ChatInputCommandInteraction, type GuildMember, type Role } from "discord.js";

import { parseReminderDelay } from "../../../modules/community/reminders/reminderTime.js";
import { hasElevatedPermissions } from "../../../modules/community/roles/roleCatalog.js";
import { getConfiguredStaffRoleIds, hasStaffRole, resolveActingMember } from "../../../support/access/staffAccess.js";
import { registerApplicationCommand } from "../../../support/commands/registerApplicationCommand.js";

const DESCRIPTION = "Staff: give a role that takes itself back after a while.";

const data = new SlashCommandBuilder()
  .setName("temprole")
  .setDescription(DESCRIPTION)
  .setContexts(InteractionContextType.Guild)
  .addSubcommand((sub) => sub.setName("give").setDescription("Give a member a role for a set time.")
    .addUserOption((option) => option.setName("member").setDescription("Who gets the role.").setRequired(true))
    .addRoleOption((option) => option.setName("role").setDescription("The role; it cannot carry staff powers.").setRequired(true))
    .addStringOption((option) => option.setName("for").setDescription("How long, such as 2h, 3d or 1 week.").setRequired(true).setMaxLength(40)))
  .addSubcommand((sub) => sub.setName("remove").setDescription("Take a temporary role back now.")
    .addUserOption((option) => option.setName("member").setDescription("Who has the role.").setRequired(true))
    .addRoleOption((option) => option.setName("role").setDescription("The role to take back.").setRequired(true)))
  .addSubcommand((sub) => sub.setName("list").setDescription("See a member's temporary roles.")
    .addUserOption((option) => option.setName("member").setDescription("Who to look up.").setRequired(true)));

/** Why a role cannot be handed out this way, or null when it can. */
function refusal(actor: GuildMember, role: Role): string | null {
  if (role.managed || role.id === role.guild.id) return "Discord manages that role, so it cannot be given.";
  const protectedIds = [...getConfiguredStaffRoleIds(), process.env.OWNER_ROLE_ID, process.env.DUTY_ROLE_ID];
  if (protectedIds.includes(role.id) || hasElevatedPermissions(role.permissions.bitfield)) return "That role carries staff powers, so it cannot be temporary.";
  if (actor.id !== role.guild.ownerId && actor.roles.highest.comparePositionTo(role) <= 0) return "That role is not below your highest role.";
  if (!role.editable) return "I can't manage that role. Move my role above it.";
  return null;
}

/** `/temprole` (#212). The role is saved before it is given, so it is always taken back. */
async function execute(interaction: ChatInputCommandInteraction): Promise<void> {
  await interaction.deferReply({ flags: MessageFlags.Ephemeral });
  const answer = async (content: string): Promise<void> => { await interaction.editReply({ content, allowedMentions: { parse: [] } }); };
  const actor = await resolveActingMember(interaction);
  if (!hasStaffRole(actor)) return answer("You need a configured staff role to use this command.");
  const storage = interaction.client.tempRoles;
  if (!storage || !interaction.guild) return answer("Temporary roles need the bot's database (DATABASE_URL).");
  const sub = interaction.options.getSubcommand(true);
  const user = interaction.options.getUser("member", true);
  const guildId = interaction.guild.id;
  if (sub === "list") {
    const entries = await storage.list(guildId, user.id);
    return answer(entries.length ? entries.map((entry) => `<@&${entry.roleId}> <t:${Math.floor(entry.expiresAt.getTime() / 1000)}:R>`).join("\n") : "That member has no temporary roles.");
  }
  const role = await interaction.guild.roles.fetch(interaction.options.getRole("role", true).id);
  if (!role) return answer("That role no longer exists.");
  const member = await interaction.guild.members.fetch(user.id).catch(() => null);
  if (!member) return answer("That member is not in this server.");
  if (sub === "remove") {
    if (!(await storage.list(guildId, user.id)).some((entry) => entry.roleId === role.id)) return answer("That member has no temporary role like that.");
    try {
      await member.roles.remove(role, `/temprole remove by ${interaction.user.id}`);
    } catch {
      return answer("I couldn't take the role back. Check that my role is above it.");
    }
    await storage.remove(guildId, user.id, role.id);
    return answer(`Took <@&${role.id}> back from <@${user.id}>.`);
  }
  const why = refusal(actor, role);
  if (why) return answer(why);
  const delay = parseReminderDelay(interaction.options.getString("for", true));
  if (delay === null) return answer("I couldn't read that time. Try something like `2h`, `3d` or `1 week` (1 minute to 365 days).");
  const had = (await storage.list(guildId, user.id)).some((entry) => entry.roleId === role.id);
  // A role the member already keeps for good must not be taken away later.
  if (!had && member.roles.cache.has(role.id)) return answer("That member already has this role for good.");
  const expiresAt = new Date(Date.now() + delay);
  await storage.put({ guildId, userId: user.id, roleId: role.id, expiresAt }, interaction.user.id);
  try {
    await member.roles.add(role, `/temprole by ${interaction.user.id}`);
  } catch {
    if (!had) await storage.remove(guildId, user.id, role.id);
    return answer("I couldn't give that role. Check that my role is above it.");
  }
  await answer(`<@${user.id}> has <@&${role.id}> until <t:${Math.floor(expiresAt.getTime() / 1000)}:f>.`);
}

class TempRoleCommand extends Command {
  public constructor(context: Command.LoaderContext, options: Command.Options) {
    super(context, { ...options, name: "temprole", description: DESCRIPTION, preconditions: ["InteractionRateLimit"] });
  }

  public override registerApplicationCommands(registry: Command.Registry): void {
    registerApplicationCommand(registry, data);
  }

  public override chatInputRun(interaction: Command.ChatInputCommandInteraction): Promise<void> {
    return execute(interaction);
  }
}

export { TempRoleCommand, data, execute };
