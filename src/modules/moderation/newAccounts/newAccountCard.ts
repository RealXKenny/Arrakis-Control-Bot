import { ButtonBuilder, ButtonStyle, ContainerBuilder, MessageFlags, SeparatorSpacingSize, type MessageCreateOptions, type MessageMentionOptions } from "discord.js";

import { PANEL_COLORS } from "../../../shared/discord/panelStyle.js";

/** Button IDs on a review card: `new-account:approve:<userId>` and `new-account:kick:<userId>`. */
const NEW_ACCOUNT_BUTTON_PREFIX = "new-account:";
const DAY_MS = 86_400_000;
const HOUR_MS = 3_600_000;

type ReviewAction = "approve" | "kick";
type ReviewOutcome = "approved" | "kicked" | "left";

/** A Components V2 card that can be both sent and edited in place. */
interface ReviewCard {
  components: ContainerBuilder[];
  flags: MessageFlags.IsComponentsV2;
  allowedMentions: MessageMentionOptions;
}

interface ReviewSubject {
  userId: string;
  /** The member's username, shown beside the mention because a mention of someone who left shows only an ID. */
  username: string;
  accountCreatedAt: Date;
  heldAt: Date;
}

const unix = (date: Date): number => Math.floor(date.getTime() / 1_000);

/** True when the account is younger than the minimum age (both in milliseconds since the epoch). */
function isNewAccount(accountCreatedAt: number, now: number, minAgeDays: number): boolean {
  return now - accountCreatedAt < minAgeDays * DAY_MS;
}

/** The account's age in words for staff: "3 days", "5 hours" or "under an hour". */
function describeAccountAge(accountCreatedAt: Date, now: Date): string {
  const age = Math.max(0, now.getTime() - accountCreatedAt.getTime());
  if (age >= DAY_MS) { const days = Math.floor(age / DAY_MS); return `${days} day${days === 1 ? "" : "s"}`; }
  if (age >= HOUR_MS) { const hours = Math.floor(age / HOUR_MS); return `${hours} hour${hours === 1 ? "" : "s"}`; }
  return "under an hour";
}

/** Reads a review button's ID; null for any other button or a malformed user ID. */
function parseReviewButton(customId: string): { action: ReviewAction; userId: string } | null {
  const match = /^new-account:(approve|kick):(\d{17,20})$/.exec(customId);
  return match ? { action: match[1] as ReviewAction, userId: match[2]! } : null;
}

function subjectLines(subject: ReviewSubject, minAgeDays: number): string[] {
  return [
    `**Member:** <@${subject.userId}> (${subject.username}, ${subject.userId})`,
    `**Account created:** <t:${unix(subject.accountCreatedAt)}:f>, ${describeAccountAge(subject.accountCreatedAt, subject.heldAt)} before joining`,
    `**Joined:** <t:${unix(subject.heldAt)}:R>`,
    `**Why held:** accounts younger than ${minAgeDays} day${minAgeDays === 1 ? "" : "s"} wait for staff review`,
  ];
}

/**
 * The staff card for one held member, with Approve and Kick buttons. Mentions are shown but never ping. The buttons
 * check the clicker's permissions when pressed; who can see the review channel is not the security boundary.
 */
function buildReviewCard(subject: ReviewSubject, minAgeDays: number): ReviewCard {
  const container = new ContainerBuilder()
    .setAccentColor(PANEL_COLORS.warning)
    .addTextDisplayComponents((text) => text.setContent("## New account held for review"))
    .addTextDisplayComponents((text) => text.setContent(subjectLines(subject, minAgeDays).join("\n")))
    .addSeparatorComponents((separator) => separator.setSpacing(SeparatorSpacingSize.Small))
    .addActionRowComponents((row) => row.setComponents(
      new ButtonBuilder().setCustomId(`${NEW_ACCOUNT_BUTTON_PREFIX}approve:${subject.userId}`).setLabel("Approve").setStyle(ButtonStyle.Success),
      new ButtonBuilder().setCustomId(`${NEW_ACCOUNT_BUTTON_PREFIX}kick:${subject.userId}`).setLabel("Kick").setStyle(ButtonStyle.Danger),
    ))
    .addTextDisplayComponents((text) => text.setContent("-# Approve lets them into the server. Kick removes them; they can join again later."));
  return { components: [container], flags: MessageFlags.IsComponentsV2, allowedMentions: { parse: [] } };
}

/** The card once the review is over, without buttons, so nobody acts on it twice. */
function buildReviewClosed(subject: ReviewSubject, minAgeDays: number, outcome: ReviewOutcome, by: string | null, at: Date): ReviewCard {
  const result = {
    approved: { title: "## New account approved", line: `**Approved by** <@${by}> <t:${unix(at)}:R>`, color: PANEL_COLORS.success },
    kicked: { title: "## New account kicked", line: `**Kicked by** <@${by}> <t:${unix(at)}:R>`, color: PANEL_COLORS.danger },
    left: { title: "## New account left", line: `**Left the server** <t:${unix(at)}:R>, before anyone reviewed them`, color: PANEL_COLORS.neutral },
  }[outcome];
  const container = new ContainerBuilder()
    .setAccentColor(result.color)
    .addTextDisplayComponents((text) => text.setContent(result.title))
    .addTextDisplayComponents((text) => text.setContent([...subjectLines(subject, minAgeDays), result.line].join("\n")));
  return { components: [container], flags: MessageFlags.IsComponentsV2, allowedMentions: { parse: [] } };
}

/**
 * The DM a held member gets. Each line is a whole catalog phrase (the server name and the day count are template
 * values), so the member reads it in their language.
 */
function buildHeldDm(serverName: string, minAgeDays: number): MessageCreateOptions {
  const lines = [
    "## Your account is waiting for review",
    `You joined **${serverName}**.`,
    minAgeDays === 1
      ? "Discord accounts younger than 1 day are checked by staff before they can use the whole server."
      : `Discord accounts younger than ${minAgeDays} days are checked by staff before they can use the whole server.`,
    "There is nothing you need to do. You will get access as soon as a moderator approves you.",
    "-# This keeps spam and raid accounts out. Thanks for your patience.",
  ];
  return { content: lines.join("\n"), allowedMentions: { parse: [] } };
}

export { NEW_ACCOUNT_BUTTON_PREFIX, buildHeldDm, buildReviewCard, buildReviewClosed, describeAccountAge, isNewAccount, parseReviewButton, type ReviewAction, type ReviewCard, type ReviewOutcome, type ReviewSubject };
