import { ChannelType, ContainerBuilder, MessageFlags, PermissionFlagsBits, SeparatorSpacingSize, SlashCommandBuilder, type ChatInputCommandInteraction } from "discord.js";

import type { LinkRule } from "../../../infrastructure/database/moderation/LinkRuleRepository.js";
import { ALWAYS_ALLOWED, MAX_DOMAINS, parseDomainList } from "../../../modules/moderation/allowed-links/linkPolicy.js";
import { createV2Response, type ResponseBanner } from "../../../shared/discord/componentFactory.js";
import { truncateDiscordText } from "../../../shared/discord/discordLimits.js";
import { PANEL_COLORS } from "../../../shared/discord/panelStyle.js";

const RESPONSE_BANNER: ResponseBanner = { artwork: "moderation", title: "Moderation", subtitle: "Allowed links", detail: "Staff action" };
const ACTIONS = ["set", "list", "clear"] as const;

const data = new SlashCommandBuilder()
  .setName("allowed-links")
  .setDescription("Choose which websites may be linked in a channel; other links are removed.")
  .addStringOption((option) => option.setName("action").setDescription("What to do.").setRequired(true).addChoices(
    { name: "Set a channel's allowed sites", value: "set" },
    { name: "List channels with a rule", value: "list" },
    { name: "Remove a channel's rule", value: "clear" },
  ))
  .addChannelOption((option) => option.setName("channel").setDescription("Channel the rule is for; its threads follow it (set, remove).").addChannelTypes(ChannelType.GuildText, ChannelType.GuildAnnouncement, ChannelType.GuildForum, ChannelType.GuildVoice))
  .addStringOption((option) => option.setName("sites").setDescription("Sites allowed, such as youtube.com, twitch.tv; empty allows Discord links only (set).").setMaxLength(1_000));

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

/** One rule as a line: the channel and its sites. */
function describeRule(rule: Pick<LinkRule, "channelId" | "domains">): string {
  return `<#${rule.channelId}>: ${rule.domains.length ? rule.domains.join(", ") : "Discord links only"}`;
}

/**
 * `/moderation allowed-links` (#108): staff with Manage Channels set, list and remove a channel's allowed websites.
 * Replies are private. Staff, members with Manage Messages and `ALLOWED_LINKS_EXEMPT_ROLE_IDS` are never checked.
 */
async function execute(interaction: ChatInputCommandInteraction): Promise<void> {
  await interaction.deferReply({ flags: MessageFlags.Ephemeral });
  const service = interaction.client.allowedLinks;
  if (!interaction.inGuild() || !interaction.guildId) {
    await show(interaction, "## Allowed links", ["This command can only be used inside a server."], PANEL_COLORS.danger);
    return;
  }
  if (!service) {
    await show(interaction, "## Allowed links", ["Allowed links need the bot's database, which isn't set up."], PANEL_COLORS.danger);
    return;
  }
  if (!interaction.memberPermissions.has(PermissionFlagsBits.ManageChannels)) {
    await show(interaction, "## 🔒 Permission denied", ["You need the Manage Channels permission to manage allowed links."], PANEL_COLORS.danger);
    return;
  }
  const action = interaction.options.getString("action", true) as (typeof ACTIONS)[number];
  if (!ACTIONS.includes(action)) {
    await show(interaction, "## Allowed links", ["Unknown action. Refresh Discord's command list and try again."], PANEL_COLORS.danger);
    return;
  }

  if (action === "list") {
    const rules = service.list(interaction.guildId);
    await show(interaction, "## 🔗 Allowed links", rules.length
      ? [...rules.map(describeRule), "", `-# Discord's own links (${ALWAYS_ALLOWED.join(", ")}) are always allowed. Staff, members with Manage Messages and exempt roles are not checked.`]
      : ["No channel has a rule, so links are allowed everywhere. Add one with `action:Set a channel's allowed sites`."]);
    return;
  }

  const channel = interaction.options.getChannel("channel");
  if (!channel) {
    await show(interaction, "## Allowed links", ["Choose the `channel`."], PANEL_COLORS.danger);
    return;
  }

  if (action === "clear") {
    const removed = await service.clear(interaction.guildId, channel.id);
    await show(interaction, "## 🔗 Allowed links", [removed ? `Removed the rule for <#${channel.id}>. Links are allowed there again.` : `<#${channel.id}> has no rule.`]);
    return;
  }

  const parsed = parseDomainList(interaction.options.getString("sites") ?? "");
  if ("invalid" in parsed) {
    await show(interaction, "## Allowed links", [`\`${parsed.invalid.replace(/`/g, "'")}\` is not a site name. Use names such as youtube.com, separated by commas (at most ${MAX_DOMAINS}).`], PANEL_COLORS.danger);
    return;
  }
  await service.set({ guildId: interaction.guildId, channelId: channel.id, domains: parsed.domains });
  await show(interaction, "## 🔗 Allowed links", [
    `Saved. ${describeRule({ channelId: channel.id, domains: parsed.domains })}`,
    "Links to other sites in that channel and its threads are removed with a short notice, and logged for staff.",
  ]);
}

export const groupedAction = { data, execute };
export { describeRule };
