import { ContainerBuilder, MessageFlags, SeparatorSpacingSize, type ChatInputCommandInteraction } from "discord.js";

import type { CaseAction, ModerationCase } from "../../../infrastructure/database/moderation/ModerationCaseRepository.js";
import { createV2Response, type ResponseBanner } from "../../../shared/discord/componentFactory.js";
import { truncateDiscordText } from "../../../shared/discord/discordLimits.js";
import { PANEL_COLORS } from "../../../shared/discord/panelStyle.js";

const RESPONSE_BANNER: ResponseBanner = { artwork: "moderation", title: "Moderation", subtitle: "Cases", detail: "Staff view" };
const ACTION_LABELS: Record<CaseAction, string> = { warn: "Warning", unwarn: "Warning removed", timeout: "Timeout", kick: "Kick", ban: "Ban", unban: "Unban" };

const caseTime = (entry: ModerationCase): string => `<t:${Math.floor(entry.createdAt.getTime() / 1000)}:f>`;

async function showCases(interaction: ChatInputCommandInteraction, title: string, lines: readonly string[], accent: number = PANEL_COLORS.accent): Promise<void> {
  const container = new ContainerBuilder()
    .setAccentColor(accent)
    .addTextDisplayComponents((text) => text.setContent(title))
    .addSeparatorComponents((separator) => separator.setSpacing(SeparatorSpacingSize.Small))
    .addTextDisplayComponents((text) => text.setContent(truncateDiscordText(lines.join("\n"), 3_200)));
  await interaction.editReply({ ...createV2Response([container], [], RESPONSE_BANNER), flags: MessageFlags.IsComponentsV2, allowedMentions: { parse: [] } });
}

export { ACTION_LABELS, caseTime, showCases };
