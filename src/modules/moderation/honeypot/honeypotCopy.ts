import { ButtonBuilder, ButtonStyle, ContainerBuilder, MessageFlags, SectionBuilder, TextDisplayBuilder, type MessageCreateOptions } from "discord.js";
import type { HoneypotAction, HoneypotConfig } from "../../../infrastructure/config/honeypot.js";
import { PANEL_COLORS } from "../../../shared/discord/panelStyle.js";

/** The Unban button on a log entry works for a day after the catch; older bans go through Server Settings. */
const UNBAN_BUTTON_HOURS = 24;
const UNBAN_PREFIX = "honeypot-unban:";

/** One line for the public warning: what posting in the trap does, in the configured mode. */
function warningConsequence(config: Pick<HoneypotConfig, "action" | "timeoutMinutes">): string {
  switch (config.action) {
    case "softban": return "This channel catches spam bots and hacked accounts. Anyone who posts here is **kicked automatically** and their recent messages are deleted.";
    case "ban": return "This channel catches spam bots and hacked accounts. Anyone who posts here is **banned automatically** and their recent messages are deleted.";
    case "timeout": return `This channel catches spam bots and hacked accounts. Anyone who posts here is **timed out for ${config.timeoutMinutes} minutes**.`;
    case "log": return "This channel catches spam bots and hacked accounts. Messages posted here are **removed and reported to staff**.";
  }
}

const WARNING_FOOTER = "-# Staff are exempt. Posted here by mistake? Contact staff through the support process.";

/** Label of the counter button under the warning; pressing it shows the full Status. */
function counterLabel(action: HoneypotAction, caught: string | undefined): string {
  if (caught === undefined) return "Status";
  const noun = { softban: "Kicks", ban: "Bans", timeout: "Timeouts", log: "Caught" }[action];
  return `${noun}: ${caught}`;
}

/** Past tense used in DMs and logs, for example "kicked" in "was kicked for posting". */
function actionDone(config: Pick<HoneypotConfig, "action" | "timeoutMinutes">): string {
  switch (config.action) {
    case "softban": return "kicked";
    case "ban": return "banned";
    case "timeout": return `timed out for ${config.timeoutMinutes} minutes`;
    case "log": return "reported to staff";
  }
}

function escapeName(name: string): string {
  return name.replace(/[\\*_~`|>#[\]()-]/g, "\\$&").slice(0, 100);
}

interface DmDetails {
  guildName: string;
  messageUrl: string;
  /** Owners and staff are never moderated; they get the DM marked as a preview so they can see what members get. */
  preview: boolean;
}

/** The private note to a caught member: what happened and how to secure an account that was likely taken over. */
function honeypotDm(config: Readonly<HoneypotConfig>, details: DmDetails): MessageCreateOptions {
  const guild = `**${escapeName(details.guildName)}**`;
  const opening = config.action === "log"
    ? `Your message in ${guild} was removed and reported to staff because it was sent in a [trap channel](${details.messageUrl}) that only spam bots post in.`
    : config.action === "timeout"
      ? `You were ${actionDone(config)} in ${guild} because your account sent a message in a [trap channel](${details.messageUrl}) that only spam bots post in.`
      : `You were ${actionDone(config)} from ${guild} because your account sent a message in a [trap channel](${details.messageUrl}) that only spam bots post in.`;
  const lines = [
    "## Honeypot triggered",
    opening,
    "If you didn't send it, someone else probably has access to your account through malware, a stolen login or a leaked password. Change your password, turn on two-factor authentication, sign out of other devices under User Settings → Devices, and scan your computer.",
  ];
  if (config.reinviteUrl && config.action === "softban") lines.push(`Once your account is safe again, you are welcome back: ${config.reinviteUrl}`);
  const container = new ContainerBuilder().setAccentColor(PANEL_COLORS.warning)
    .addTextDisplayComponents((text) => text.setContent(lines.join("\n\n")))
    .addTextDisplayComponents((text) => text.setContent(`-# Automatic message from ${guild}. Replies are not read.`));
  const components: Array<ContainerBuilder | TextDisplayBuilder> = [container];
  if (details.preview) components.push(new TextDisplayBuilder().setContent("-# Preview only: you are exempt as the server owner or staff, so nothing happened to your account."));
  return { components, flags: MessageFlags.IsComponentsV2, allowedMentions: { parse: [] } };
}

type LogKind =
  | { kind: "done" }
  | { kind: "still-banned" }
  | { kind: "failed"; permission: string }
  | { kind: "exempt"; who: "owner" | "staff" }
  | { kind: "unresolved" };

interface LogDetails {
  userId: string;
  channelId: string;
  createdAt: number;
  joinedAt?: number | null;
  /** Extra outcome lines, such as a DM that could not be delivered. */
  notes: string[];
}

function unbanButton(userId: string): ButtonBuilder {
  return new ButtonBuilder().setCustomId(`${UNBAN_PREFIX}${userId}`).setLabel("Unban").setStyle(ButtonStyle.Secondary);
}

/** Staff log entry. Mentions render as names but never ping. */
function honeypotLog(config: Readonly<HoneypotConfig>, outcome: LogKind, details: LogDetails): MessageCreateOptions {
  const user = `<@${details.userId}>`;
  const channel = `<#${details.channelId}>`;
  let headline: string;
  switch (outcome.kind) {
    case "done": headline = `${user} was ${actionDone(config)} for posting in ${channel}.`; break;
    case "still-banned": headline = `${user} was banned for posting in ${channel}, but the unban half of the kick failed, so they are still banned. Use Unban below or Server Settings → Bans.`; break;
    case "failed": headline = `⚠️ ${user} posted in ${channel}, but I could not ${config.action === "softban" ? "kick" : config.action === "timeout" ? "time out" : config.action} them. Check that my role is above theirs and that I have ${outcome.permission}.`; break;
    case "exempt": headline = `${user} posted in ${channel}, but they are ${outcome.who === "owner" ? "the server owner" : "staff"}, so nothing was done.`; break;
    case "unresolved": headline = `${user} posted in ${channel}, but their membership could not be loaded, so nothing was done.`; break;
  }
  const facts = [`User ID: \`${details.userId}\``, `Created <t:${Math.floor(details.createdAt / 1000)}:R>`];
  if (details.joinedAt) facts.push(`Joined <t:${Math.floor(details.joinedAt / 1000)}:R>`);
  const text = [headline, `-# ${facts.join(" · ")}`, ...details.notes.map((note) => `-# ${note}`)].join("\n");
  const offerUnban = (outcome.kind === "done" && config.action === "ban") || outcome.kind === "still-banned";
  const container = new ContainerBuilder().setAccentColor(outcome.kind === "done" ? PANEL_COLORS.danger : PANEL_COLORS.warning);
  if (offerUnban) container.addSectionComponents(new SectionBuilder().addTextDisplayComponents((display) => display.setContent(text)).setButtonAccessory(unbanButton(details.userId)));
  else container.addTextDisplayComponents((display) => display.setContent(text));
  return { components: [container], flags: MessageFlags.IsComponentsV2, allowedMentions: { parse: [] } };
}

export { actionDone, counterLabel, honeypotDm, honeypotLog, UNBAN_BUTTON_HOURS, UNBAN_PREFIX, warningConsequence, WARNING_FOOTER };
export type { LogKind };
