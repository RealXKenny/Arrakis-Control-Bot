import { container } from "@sapphire/framework";
import { ChannelType, ContainerBuilder, MessageFlags, PermissionFlagsBits, SeparatorSpacingSize, SlashCommandBuilder, type ChatInputCommandInteraction } from "discord.js";

import { scopedLogger } from "../../../client/logger.js";
import { readVerifiedRoleId } from "../../../modules/community/verification/autoVerify.js";
import { discordRaidGuild, type StartResult } from "../../../modules/moderation/raid/RaidModeService.js";
import { describeRaidSettings } from "../../../modules/moderation/raid/raidPanel.js";
import { DEFAULT_RAID_SLOWMODE_SECONDS, RAID_SLOWMODE_CHOICES } from "../../../modules/moderation/raid/raidPolicy.js";
import { createV2Response, type ResponseBanner } from "../../../shared/discord/componentFactory.js";
import { truncateDiscordText } from "../../../shared/discord/discordLimits.js";
import { PANEL_COLORS } from "../../../shared/discord/panelStyle.js";

const RESPONSE_BANNER: ResponseBanner = { artwork: "moderation", title: "Moderation", subtitle: "Raid mode", detail: "Staff action" };
const ACTIONS = ["on", "off", "status", "admit"] as const;
type RaidAction = typeof ACTIONS[number];

const data = new SlashCommandBuilder()
  .setName("raid")
  .setDescription("Raid mode: slowmode, paused invites and new members held for review.")
  .addStringOption((option) => option.setName("action").setDescription("What to do.").setRequired(true).addChoices(
    { name: "Turn raid mode on", value: "on" },
    { name: "Turn raid mode off and put everything back", value: "off" },
    { name: "Show raid mode", value: "status" },
    { name: "Let a held member in", value: "admit" },
  ))
  .addIntegerOption((option) => option.setName("slowmode").setDescription("Slowmode for text channels while raid mode is on (default 30 seconds).")
    .addChoices(...RAID_SLOWMODE_CHOICES.map((seconds) => ({ name: seconds < 60 ? `${seconds} seconds` : `${seconds / 60} minute${seconds === 60 ? "" : "s"}`, value: seconds }))))
  .addBooleanOption((option) => option.setName("pause-invites").setDescription("Pause invites while raid mode is on (default yes)."))
  .addBooleanOption((option) => option.setName("hold-joins").setDescription("Hold new members for review while raid mode is on (default yes)."))
  .addChannelOption((option) => option.setName("review-channel").setDescription("Staff channel for the raid mode card and the held members list.").addChannelTypes(ChannelType.GuildText))
  .addUserOption((option) => option.setName("member").setDescription("The held member to let in."))
  .addStringOption((option) => option.setName("held").setDescription("What happens to held members when raid mode ends (default: let them in).").addChoices(
    { name: "Let them in", value: "admit" },
    { name: "Kick them", value: "kick" },
  ));

function card(title: string, lines: readonly string[], accent: number): ContainerBuilder {
  return new ContainerBuilder()
    .setAccentColor(accent)
    .addTextDisplayComponents((text) => text.setContent(title))
    .addSeparatorComponents((separator) => separator.setSpacing(SeparatorSpacingSize.Small))
    .addTextDisplayComponents((text) => text.setContent(truncateDiscordText(lines.join("\n"), 3_000)));
}

async function show(interaction: ChatInputCommandInteraction, title: string, lines: readonly string[], accent: number = PANEL_COLORS.accent): Promise<void> {
  await interaction.editReply({ ...createV2Response([card(title, lines, accent)], [], RESPONSE_BANNER), flags: MessageFlags.IsComponentsV2, allowedMentions: { parse: [] } });
}

/** What turning raid mode on did, for the staff reply. */
function describeStart(result: StartResult): string[] {
  const lines = [`**Slowmode:** ${result.state.slowmodeSeconds} seconds in ${result.slowed} channel${result.slowed === 1 ? "" : "s"}${result.alreadySlow ? ` (${result.alreadySlow} already as slow or slower, left alone)` : ""}`];
  if (result.notManageable || result.failed.length) lines.push(`**Not slowed:** ${result.notManageable + result.failed.length} channel${result.notManageable + result.failed.length === 1 ? "" : "s"} the bot can't edit (it needs Manage Channels there)`);
  lines.push({
    paused: "**Invites:** paused",
    "already-paused": "**Invites:** already paused, so raid mode leaves them as they are",
    "not-asked": "**Invites:** not changed",
    failed: "**Invites:** Discord refused to pause them. The bot needs Manage Server.",
  }[result.invites]);
  lines.push(result.holdKind === "role"
    ? "**New members:** held without the verified role until you let them in"
    : result.holdKind === "timeout"
      ? "**New members:** timed out until you let them in, because no verified role is set"
      : "**New members:** let in as usual");
  if (!result.statusPosted) lines.push("**Review channel:** the bot couldn't post there; check that it can send messages in that channel.");
  lines.push("", "`/moderation raid off` puts all of this back.");
  return lines;
}

/**
 * `/moderation raid` (#79): one command turns raid mode on (slowmode, paused invites, held joins) and one turns it off,
 * putting back exactly what raid mode changed. Staff rank is checked by the grouped command; turning raid mode on or
 * off also needs Manage Channels and letting a member in needs Moderate Members, both checked here at execution
 * because command visibility is not a security boundary. Replies are private.
 */
async function execute(interaction: ChatInputCommandInteraction): Promise<void> {
  await interaction.deferReply({ flags: MessageFlags.Ephemeral });
  const guild = interaction.guild;
  const service = interaction.client.raidMode;
  if (!interaction.inGuild() || !guild) {
    await show(interaction, "## Raid mode", ["This command can only be used inside a server."], PANEL_COLORS.danger);
    return;
  }
  if (!service) {
    await show(interaction, "## Raid mode", ["Raid mode needs the bot's database, which isn't set up."], PANEL_COLORS.danger);
    return;
  }
  const action = interaction.options.getString("action", true) as RaidAction;
  if (!ACTIONS.includes(action)) {
    await show(interaction, "## Raid mode", ["Unknown action. Refresh Discord's command list and try again."], PANEL_COLORS.danger);
    return;
  }
  const permissions = interaction.memberPermissions;
  if ((action === "on" || action === "off") && !permissions.has(PermissionFlagsBits.ManageChannels)) {
    await show(interaction, "## 🔒 Permission denied", ["You need the Manage Channels permission to turn raid mode on or off."], PANEL_COLORS.danger);
    return;
  }
  if (action === "admit" && !permissions.has(PermissionFlagsBits.ModerateMembers)) {
    await show(interaction, "## 🔒 Permission denied", ["You need the Moderate Members permission to let held members in."], PANEL_COLORS.danger);
    return;
  }

  const handle = discordRaidGuild(guild);
  const verifiedRoleId = readVerifiedRoleId();
  try {
    if (action === "status") {
      const state = service.status(guild.id);
      await show(interaction, "## Raid mode", state
        ? [`Raid mode is on since <t:${Math.floor(state.startedAt.getTime() / 1_000)}:R>, started by <@${state.startedBy}>.`, ...describeRaidSettings(state), `**Held members:** ${state.held.length}`, `**Slowed channels:** ${state.channels.length}`]
        : ["Raid mode is off."]);
      return;
    }
    if (action === "admit") {
      const member = interaction.options.getUser("member");
      if (!member) { await show(interaction, "## Raid mode", ["Choose the `member` to let in."], PANEL_COLORS.warning); return; }
      const result = await service.admit(handle, member.id, verifiedRoleId);
      const answers = {
        admitted: [`<@${member.id}> is let in.`],
        "not-held": [`<@${member.id}> isn't held by raid mode.`],
        left: [`<@${member.id}> already left the server.`],
        failed: [`The bot couldn't let <@${member.id}> in. Check its role position and permissions.`],
      } as const;
      await show(interaction, "## Raid mode", answers[result], result === "admitted" ? PANEL_COLORS.success : PANEL_COLORS.warning);
      return;
    }
    if (action === "on") {
      const result = await service.start(handle, {
        startedBy: interaction.user.id,
        slowmodeSeconds: interaction.options.getInteger("slowmode") ?? DEFAULT_RAID_SLOWMODE_SECONDS,
        pauseInvites: interaction.options.getBoolean("pause-invites") ?? true,
        holdJoins: interaction.options.getBoolean("hold-joins") ?? true,
        reviewChannelId: interaction.options.getChannel("review-channel")?.id ?? null,
        verifiedRoleId,
      });
      if (result.kind === "already-on") {
        await show(interaction, "## Raid mode is already on", [`Started by <@${result.state.startedBy}> <t:${Math.floor(result.state.startedAt.getTime() / 1_000)}:R>.`, ...describeRaidSettings(result.state)], PANEL_COLORS.warning);
        return;
      }
      await show(interaction, "## Raid mode is on", describeStart(result), PANEL_COLORS.danger);
      return;
    }
    const held = interaction.options.getString("held") === "kick" ? "kick" : "admit";
    const result = await service.end(handle, interaction.user.id, held, verifiedRoleId);
    if (result.kind === "not-on") { await show(interaction, "## Raid mode", ["Raid mode is already off."]); return; }
    await show(interaction, "## Raid mode is off", result.summary, result.failed.length || result.invites === "failed" || result.heldFailed ? PANEL_COLORS.warning : PANEL_COLORS.success);
  } catch (error: unknown) {
    // Storage failures land here; the service logs Discord refusals itself and reports them in the result.
    scopedLogger(container.logger, "MODERATION").error(`Raid mode ${action} failed.`, error);
    await show(interaction, "## Raid mode", ["Raid mode couldn't be changed because the bot's database isn't answering. Try again in a moment."], PANEL_COLORS.danger);
  }
}

export const groupedAction = { data, execute };
export { describeStart };
