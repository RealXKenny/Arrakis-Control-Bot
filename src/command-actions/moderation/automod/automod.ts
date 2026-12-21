import { ChannelType, ContainerBuilder, MessageFlags, PermissionFlagsBits, SeparatorSpacingSize, SlashCommandBuilder, escapeMarkdown, type ChatInputCommandInteraction } from "discord.js";

import { loadAutoModConfig } from "../../../infrastructure/config/automod.js";
import { listAutoModRules, syncAutoModRules, type AutoModSyncResult } from "../../../modules/moderation/automod/automodRules.js";
import { createV2Response, type ResponseBanner } from "../../../shared/discord/componentFactory.js";
import { truncateDiscordText } from "../../../shared/discord/discordLimits.js";
import { PANEL_COLORS } from "../../../shared/discord/panelStyle.js";
import { getConfiguredStaffRoleIds } from "../../../support/access/staffAccess.js";

const RESPONSE_BANNER: ResponseBanner = { artwork: "moderation", title: "Moderation", subtitle: "AutoMod rules", detail: "Staff setup" };
const ACTIONS = ["apply", "status", "remove"] as const;
type AutoModAction = typeof ACTIONS[number];

const data = new SlashCommandBuilder()
  .setName("automod")
  .setDescription("Set up AutoMod rules against scam links, mass mentions and invite spam.")
  .addStringOption((option) => option.setName("action").setDescription("What to do (default: create or update the rules).").addChoices(
    { name: "Create or update the rules", value: "apply" },
    { name: "Show the rules", value: "status" },
    { name: "Delete the bot's rules", value: "remove" },
  ))
  .addChannelOption((option) => option.setName("alert-channel").setDescription("Staff channel that gets each blocked message with the member.").addChannelTypes(ChannelType.GuildText));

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

const bullet = (names: readonly string[]): string[] => names.map((name) => `- ${escapeMarkdown(name)}`);

/** The summary staff see after an apply or remove: what changed, what stayed and what was left out and why. */
function describeSync(result: AutoModSyncResult, alertChannelId: string | null | undefined): string[] {
  const lines: string[] = [];
  if (result.created.length) lines.push(`**Created**`, ...bullet(result.created));
  if (result.updated.length) lines.push(`**Updated**`, ...bullet(result.updated));
  if (result.unchanged.length) lines.push(`**Already up to date**`, ...bullet(result.unchanged));
  if (result.removed.length) lines.push(`**Deleted**`, ...bullet(result.removed));
  if (result.skipped.length) lines.push(`**Left out**`, ...bullet(result.skipped));
  if (!lines.length) lines.push("Nothing changed.");
  if (alertChannelId === undefined) return lines;
  lines.push("", alertChannelId
    ? `Each blocked message is posted in <#${alertChannelId}> with the member, the message and the rule that blocked it.`
    : "No alert channel is set, so blocked messages are not posted for staff. Run this again with `alert-channel`.");
  return lines;
}

/**
 * `/moderation automod` (#55): creates or updates the bot's Discord AutoMod rules (known scam links, mass mentions,
 * invite spam, Discord's spam and slur filters) in one step, shows them, or deletes them. It uses the same settings and
 * code as the startup sync (`AUTOMOD_*`), whatever `AUTOMOD_RULES` says, so staff can set the rules up without a
 * restart. The chosen alert channel is kept on the rules, and the startup sync keeps it while
 * `AUTOMOD_ALERT_CHANNEL_ID` is empty. Needs a staff role (checked by the grouped command) and Manage Server, checked
 * here at execution because Discord's command visibility is not a security boundary.
 */
async function execute(interaction: ChatInputCommandInteraction): Promise<void> {
  await interaction.deferReply({ flags: MessageFlags.Ephemeral });
  const guild = interaction.guild;
  const botId = interaction.client.user?.id;
  if (!interaction.inGuild() || !guild || !botId) {
    await show(interaction, "## AutoMod rules", ["This command can only be used inside a server."], PANEL_COLORS.danger);
    return;
  }
  const action = (interaction.options.getString("action") ?? "apply") as AutoModAction;
  if (!ACTIONS.includes(action)) {
    await show(interaction, "## AutoMod rules", ["Unknown action. Refresh Discord's command list and try again."], PANEL_COLORS.danger);
    return;
  }
  if (action !== "status" && !interaction.memberPermissions.has(PermissionFlagsBits.ManageGuild)) {
    await show(interaction, "## 🔒 Permission denied", ["You need the Manage Server permission to change the AutoMod rules."], PANEL_COLORS.danger);
    return;
  }

  let config;
  try {
    config = loadAutoModConfig();
  } catch (error: unknown) {
    await show(interaction, "## AutoMod rules", [`The AutoMod settings are invalid: ${escapeMarkdown(error instanceof Error ? error.message : String(error))}`], PANEL_COLORS.danger);
    return;
  }

  try {
    if (action === "status") {
      const rules = await listAutoModRules(guild, botId);
      const lines = rules.length
        ? rules.map((rule) => `- ${escapeMarkdown(rule.name)}${rule.enabled ? "" : " (turned off in Discord)"}${rule.alertChannelId ? ` · alerts in <#${rule.alertChannelId}>` : ""}`)
        : ["The bot has made no AutoMod rules in this server yet. Run `/moderation automod` to create them."];
      await show(interaction, "## AutoMod rules", lines);
      return;
    }
    const channel = interaction.options.getChannel("alert-channel");
    const alertChannelId = channel?.id ?? config.alertChannelId;
    const result = await syncAutoModRules(guild, { ...config, mode: action === "remove" ? "remove" : "on", alertChannelId }, botId, getConfiguredStaffRoleIds());
    const shownAlert = action === "remove" ? undefined : alertChannelId ?? (await listAutoModRules(guild, botId)).find((rule) => rule.alertChannelId)?.alertChannelId ?? null;
    await show(interaction, action === "remove" ? "## AutoMod rules deleted" : "## AutoMod rules updated", describeSync(result, shownAlert), result.skipped.length ? PANEL_COLORS.warning : PANEL_COLORS.accent);
  } catch (error: unknown) {
    // Discord answers 50013 when the bot lacks Manage Server or the alert channel can't be seen.
    await show(interaction, "## AutoMod rules", [`Discord refused the change: ${escapeMarkdown(error instanceof Error ? error.message : String(error))}`, "Check that the bot has Manage Server and can see the alert channel."], PANEL_COLORS.danger);
  }
}

export const groupedAction = { data, execute };
export { describeSync };
