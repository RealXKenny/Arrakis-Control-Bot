import { ContainerBuilder, MessageFlags, SeparatorSpacingSize, SlashCommandBuilder, escapeMarkdown, type ChatInputCommandInteraction } from "discord.js";

import { caseLine } from "../../../modules/moderation/cases/recordCase.js";
import { describeMinutes, nextStep } from "../../../modules/moderation/warnings/warningPolicy.js";
import type { WarnResult } from "../../../modules/moderation/warnings/WarningService.js";
import { createV2Response, type ResponseBanner } from "../../../shared/discord/componentFactory.js";
import { PANEL_COLORS } from "../../../shared/discord/panelStyle.js";
import { canModerateMember } from "../../../support/access/staffAccess.js";

const RESPONSE_BANNER: ResponseBanner = { artwork: "moderation", title: "Moderation", subtitle: "Member warning", detail: "Staff action" };
const MAX_POINTS = 10;

const data = new SlashCommandBuilder()
  .setName("warn")
  .setDescription("Warn a member. Warning points add up and time the member out at set totals.")
  .addUserOption((option) => option.setName("user").setDescription("Member to warn.").setRequired(true))
  .addStringOption((option) => option.setName("reason").setDescription("Why the member is warned. They see it in a DM.").setRequired(true).setMaxLength(400))
  .addIntegerOption((option) => option.setName("points").setDescription("Warning points, 1 to 10 (default 1).").setMinValue(1).setMaxValue(MAX_POINTS));

function card(title: string, lines: readonly string[], accent: number, footer?: string): ContainerBuilder {
  const container = new ContainerBuilder()
    .setAccentColor(accent)
    .addTextDisplayComponents((text) => text.setContent(title))
    .addSeparatorComponents((separator) => separator.setSpacing(SeparatorSpacingSize.Small))
    .addTextDisplayComponents((text) => text.setContent(lines.join("\n")));
  if (footer) container.addTextDisplayComponents((text) => text.setContent(`-# ${footer}`));
  return container;
}

async function show(interaction: ChatInputCommandInteraction, container: ContainerBuilder): Promise<void> {
  await interaction.editReply({ ...createV2Response([container], [], RESPONSE_BANNER), flags: MessageFlags.IsComponentsV2, allowedMentions: { parse: [] } });
}

/** What happened with the automatic timeout, in one line for staff. */
function timeoutLine(result: WarnResult, steps: Parameters<typeof nextStep>[1]): string {
  if (result.step) {
    const length = describeMinutes(result.step.minutes);
    switch (result.timeout) {
      case "applied": return `**Timeout:** ${length} (the ${result.step.points}-point step)`;
      case "kept-longer": return `**Timeout:** the member already has a longer timeout, so it was kept`;
      case "not-moderatable": return `**Timeout:** not applied, because the bot can't time this member out`;
      default: return `**Timeout:** Discord refused the ${length} timeout; time the member out by hand`;
    }
  }
  const next = nextStep(result.total, steps);
  return next ? `**Next timeout:** at ${next.points} points (${describeMinutes(next.minutes)})` : "**Next timeout:** none, the member is past the last step";
}

/**
 * `/moderation warn` (#53). Saves the warning, applies the timeout step it reaches, DMs the member and sends the warning
 * to the dashboard member history. Staff rank is checked at execution like the other moderation commands.
 */
async function execute(interaction: ChatInputCommandInteraction): Promise<void> {
  await interaction.deferReply();
  const service = interaction.client.warnings;
  const guild = interaction.guild;
  if (!interaction.inGuild() || !guild) {
    await show(interaction, card("## ⚠️ Server only", ["This command can only be used inside a server."], PANEL_COLORS.danger));
    return;
  }
  if (!service) {
    await show(interaction, card("## Warnings unavailable", ["Warnings need the bot's database (DATABASE_URL)."], PANEL_COLORS.danger));
    return;
  }
  const user = interaction.options.getUser("user", true);
  const [moderator, target] = await Promise.all([
    guild.members.fetch(interaction.user.id).catch(() => null),
    guild.members.fetch(user.id).catch(() => null),
  ]);
  if (!moderator || !target || user.bot || !canModerateMember(moderator, target, guild.ownerId)) {
    await show(interaction, card("## ❌ Unable to warn", [`I can't warn **${escapeMarkdown(user.tag)}**. They may have left, be a bot, or have a role as high as yours.`], PANEL_COLORS.danger));
    return;
  }
  const points = interaction.options.getInteger("points") ?? 1;
  if (!Number.isInteger(points) || points < 1 || points > MAX_POINTS) {
    await show(interaction, card("## ❌ Unable to warn", [`Points must be from 1 to ${MAX_POINTS}.`], PANEL_COLORS.danger));
    return;
  }
  const reason = interaction.options.getString("reason", true).trim().slice(0, 400);

  let result: WarnResult;
  try {
    result = await service.warn({ target, moderator, points, reason, eventId: interaction.id });
  } catch {
    await show(interaction, card("## ❌ Unable to warn", ["The warning could not be saved. Try again in a moment."], PANEL_COLORS.danger));
    return;
  }

  const filed = await caseLine(interaction.client, {
    guildId: guild.id, action: "warn", userId: user.id, moderatorId: interaction.user.id, reason,
    detail: `Warning #${result.warning.id}, ${points} point${points === 1 ? "" : "s"}`,
  });
  await show(interaction, card("## ⚠️ Member warned", [
    `**Member:** ${escapeMarkdown(user.tag)}`,
    `**Points:** ${points} (${result.total} in the last ${service.windowDays} days)`,
    `**Reason:** ${escapeMarkdown(reason)}`,
    timeoutLine(result, service.steps),
    result.notified ? "**DM:** sent" : "**DM:** not delivered (their DMs are closed)",
  ], result.timeout === "applied" ? PANEL_COLORS.warning : PANEL_COLORS.accent, `${filed ? `${filed} · ` : ""}Warning #${result.warning.id} · warned by ${interaction.user.tag}`));
}

export const groupedAction = { data, execute };
export { timeoutLine };
