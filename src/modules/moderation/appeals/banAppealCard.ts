import { ActionRowBuilder, ButtonBuilder, ButtonStyle, ContainerBuilder, LabelBuilder, MessageFlags, ModalBuilder, SeparatorSpacingSize, TextInputBuilder, TextInputStyle, escapeMarkdown, type MessageCreateOptions, type MessageMentionOptions } from "discord.js";

import type { AppealableBan, BanAppeal } from "../../../infrastructure/database/moderation/BanAppealRepository.js";
import { PANEL_COLORS } from "../../../shared/discord/panelStyle.js";

/**
 * Ban appeal ids and messages (#54).
 * - `ban-appeal:<guild id>`: the **Appeal** button on the ban DM; opens the form.
 * - `ban-appeal-modal:<guild id>`: the form.
 * - `ban-appeal-review:<accept|decline>:<appeal id>`: the staff buttons on the appeal card.
 */
const BAN_APPEAL_BUTTON_PREFIX = "ban-appeal:";
const BAN_APPEAL_MODAL_PREFIX = "ban-appeal-modal:";
const BAN_APPEAL_REVIEW_PREFIX = "ban-appeal-review:";
const ANSWER_FIELD = "appeal-answer";
const CHANGE_FIELD = "appeal-change";
const MAX_ANSWER = 1_000;
const MAX_CHANGE = 500;

type ReviewDecision = "accept" | "decline";

interface AppealCard {
  components: ContainerBuilder[];
  flags: MessageFlags.IsComponentsV2;
  allowedMentions: MessageMentionOptions;
}

/** What staff see about the member beside the appeal: the ban and their history in this server. */
interface AppealContext {
  username: string;
  ban: AppealableBan;
  /** Warnings with points, newest first, or null when warnings are off or could not be read. */
  warnings: { activePoints: number; totalCount: number; recent: { points: number; reason: string; createdAt: Date }[] } | null;
  /** Appeals before this one, for any ban. */
  earlierAppeals: number;
}

const unix = (date: Date): number => Math.floor(date.getTime() / 1_000);
const snowflake = (value: string): string | null => (/^\d{17,20}$/.test(value) ? value : null);

function parseAppealButton(customId: string): string | null {
  return customId.startsWith(BAN_APPEAL_BUTTON_PREFIX) ? snowflake(customId.slice(BAN_APPEAL_BUTTON_PREFIX.length)) : null;
}

function parseAppealModal(customId: string): string | null {
  return customId.startsWith(BAN_APPEAL_MODAL_PREFIX) ? snowflake(customId.slice(BAN_APPEAL_MODAL_PREFIX.length)) : null;
}

function parseReviewButton(customId: string): { decision: ReviewDecision; appealId: number } | null {
  const match = /^ban-appeal-review:(accept|decline):(\d{1,15})$/.exec(customId);
  return match ? { decision: match[1] as ReviewDecision, appealId: Number(match[2]) } : null;
}

/**
 * The DM sent just before the ban, while the member still shares the server with the bot (afterwards Discord usually
 * refuses the DM). Each line is a whole catalog phrase, so the member reads it in their language.
 */
function buildBanDm(serverName: string, reason: string, guildId: string): MessageCreateOptions {
  const lines = [
    "## You have been banned",
    `You were banned from **${escapeMarkdown(serverName)}**.`,
    `**Reason:** ${escapeMarkdown(reason)}`,
    "If you think this was a mistake, press **Appeal** to ask staff to look at it again. You can send one appeal at a time.",
  ];
  const components = [new ActionRowBuilder<ButtonBuilder>().addComponents(new ButtonBuilder().setCustomId(`${BAN_APPEAL_BUTTON_PREFIX}${guildId}`).setLabel("Appeal").setStyle(ButtonStyle.Primary))];
  return { content: lines.join("\n"), components, allowedMentions: { parse: [] } };
}

/** The appeal form: why the ban should be lifted, and (optional) what the member will do differently. */
function buildAppealModal(guildId: string): ModalBuilder {
  return new ModalBuilder()
    .setCustomId(`${BAN_APPEAL_MODAL_PREFIX}${guildId}`)
    .setTitle("Appeal your ban")
    .addLabelComponents(
      new LabelBuilder()
        .setLabel("Why should the ban be lifted?")
        .setTextInputComponent(new TextInputBuilder().setCustomId(ANSWER_FIELD).setStyle(TextInputStyle.Paragraph).setMinLength(20).setMaxLength(MAX_ANSWER).setRequired(true)),
      new LabelBuilder()
        .setLabel("What will you do differently?")
        .setTextInputComponent(new TextInputBuilder().setCustomId(CHANGE_FIELD).setStyle(TextInputStyle.Paragraph).setMaxLength(MAX_CHANGE).setRequired(false)),
    );
}

/** The appeal text as stored: the answer, then the optional second answer under its own label. */
function appealText(answer: string, change: string): string {
  const main = answer.trim().slice(0, MAX_ANSWER);
  const extra = change.trim().slice(0, MAX_CHANGE);
  return extra ? `${main}\n\nWhat I will do differently: ${extra}` : main;
}

function quote(text: string): string {
  return text.split("\n").map((line) => `> ${escapeMarkdown(line)}`).join("\n");
}

function contextLines(appeal: BanAppeal, context: AppealContext): string[] {
  const warnings = context.warnings;
  return [
    `**Member:** <@${appeal.userId}> (${escapeMarkdown(context.username)}, ${appeal.userId})`,
    `**Banned:** <t:${unix(context.ban.bannedAt)}:f> by <@${context.ban.bannedBy}>`,
    `**Ban reason:** ${escapeMarkdown(context.ban.reason)}`,
    warnings === null
      ? "**Warnings:** not available"
      : warnings.totalCount === 0
        ? "**Warnings:** none"
        : `**Warnings:** ${warnings.totalCount} in total, ${warnings.activePoints} point${warnings.activePoints === 1 ? "" : "s"} still counting`,
    ...(warnings?.recent ?? []).slice(0, 3).map((warning) => `- ${warning.points} point${warning.points === 1 ? "" : "s"} <t:${unix(warning.createdAt)}:d>: ${escapeMarkdown(warning.reason).slice(0, 150)}`),
    `**Earlier appeals:** ${context.earlierAppeals}`,
  ];
}

/**
 * The staff card for one appeal, with Accept (unban) and Decline. Mentions are shown but never ping; the buttons check
 * Ban Members when pressed, because who can see the channel is not a security boundary.
 */
function buildAppealCard(appeal: BanAppeal, context: AppealContext): AppealCard {
  const container = new ContainerBuilder()
    .setAccentColor(PANEL_COLORS.warning)
    .addTextDisplayComponents((text) => text.setContent(`## Ban appeal #${appeal.id}`))
    .addTextDisplayComponents((text) => text.setContent(contextLines(appeal, context).join("\n")))
    .addSeparatorComponents((separator) => separator.setSpacing(SeparatorSpacingSize.Small))
    .addTextDisplayComponents((text) => text.setContent(`**Appeal** <t:${unix(appeal.createdAt)}:R>\n${quote(appeal.answer)}`))
    .addActionRowComponents((row) => row.setComponents(
      new ButtonBuilder().setCustomId(`${BAN_APPEAL_REVIEW_PREFIX}accept:${appeal.id}`).setLabel("Accept and unban").setStyle(ButtonStyle.Success),
      new ButtonBuilder().setCustomId(`${BAN_APPEAL_REVIEW_PREFIX}decline:${appeal.id}`).setLabel("Decline").setStyle(ButtonStyle.Danger),
    ))
    .addTextDisplayComponents((text) => text.setContent("-# Discuss it in the thread below. The member gets a DM with the decision."));
  return { components: [container], flags: MessageFlags.IsComponentsV2, allowedMentions: { parse: [] } };
}

/** The card once decided, without buttons, so nobody acts on it twice. */
function buildAppealClosed(appeal: BanAppeal, context: AppealContext): AppealCard {
  const accepted = appeal.status === "accepted";
  const container = new ContainerBuilder()
    .setAccentColor(accepted ? PANEL_COLORS.success : PANEL_COLORS.neutral)
    .addTextDisplayComponents((text) => text.setContent(`## Ban appeal #${appeal.id} ${accepted ? "accepted" : "declined"}`))
    .addTextDisplayComponents((text) => text.setContent([...contextLines(appeal, context), `**${accepted ? "Accepted and unbanned" : "Declined"} by** <@${appeal.decidedBy}> <t:${unix(appeal.decidedAt ?? new Date())}:R>`].join("\n")))
    .addSeparatorComponents((separator) => separator.setSpacing(SeparatorSpacingSize.Small))
    .addTextDisplayComponents((text) => text.setContent(`**Appeal** <t:${unix(appeal.createdAt)}:R>\n${quote(appeal.answer)}`));
  return { components: [container], flags: MessageFlags.IsComponentsV2, allowedMentions: { parse: [] } };
}

/** The DM with staff's decision. `nextAppealAt` is when a declined member may appeal again, or null when never. */
function buildDecisionDm(serverName: string, accepted: boolean, nextAppealAt: Date | null): MessageCreateOptions {
  const lines = accepted
    ? ["## Your ban appeal was accepted", `You are no longer banned from **${escapeMarkdown(serverName)}** and can join again.`]
    : [
      "## Your ban appeal was declined",
      `Staff of **${escapeMarkdown(serverName)}** looked at your appeal and the ban stays.`,
      nextAppealAt ? `You can appeal again from <t:${unix(nextAppealAt)}:f>.` : "This decision is final.",
    ];
  return { content: lines.join("\n"), allowedMentions: { parse: [] } };
}

export {
  ANSWER_FIELD,
  BAN_APPEAL_BUTTON_PREFIX,
  BAN_APPEAL_MODAL_PREFIX,
  BAN_APPEAL_REVIEW_PREFIX,
  CHANGE_FIELD,
  appealText,
  buildAppealCard,
  buildAppealClosed,
  buildAppealModal,
  buildBanDm,
  buildDecisionDm,
  parseAppealButton,
  parseAppealModal,
  parseReviewButton,
  type AppealCard,
  type AppealContext,
  type ReviewDecision,
};
