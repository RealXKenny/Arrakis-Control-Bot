import { ActionRowBuilder, ButtonBuilder, ButtonStyle, MessageFlags, type MessageCreateOptions } from "discord.js";

import { createContainer } from "../../../shared/discord/componentFactory.js";
import { PANEL_COLORS } from "../../../shared/discord/panelStyle.js";

/**
 * The welcome DM (#101): a short greeting with quick-start buttons, sent to a new member when they join. Text is
 * written in English as fixed lines; `sendMemberDm` translates it line by line into the member's language (their
 * dashboard language, else the language their Discord was in when they last used the bot, else the server's).
 */

/** "Don't send me welcome DMs again" under the DM. */
export const WELCOME_DM_OFF_ID = "welcome:dm:off";
/** "Turn welcome DMs back on", shown after turning them off, so a mis-tap is easy to undo. */
export const WELCOME_DM_ON_ID = "welcome:dm:on";

/** Where each quick-start button goes; a missing one is left out. */
export interface WelcomeLinks {
  link: string | null;
  roles: string | null;
  startHere: string | null;
}

const SNOWFLAKE = /^\d{17,20}$/;

/** A `https://discord.com/channels/<guild>/<channel>` link, or null for a missing or malformed id. */
export function channelUrl(guildId: string, channelId: string | null | undefined): string | null {
  return channelId && SNOWFLAKE.test(channelId) && SNOWFLAKE.test(guildId) ? `https://discord.com/channels/${guildId}/${channelId}` : null;
}

/** `WELCOME_DM=off` (or false/0/no) turns welcome DMs off; anything else, including empty, leaves them on. */
export function welcomeDmEnabled(env: NodeJS.ProcessEnv = process.env): boolean {
  return !/^(0|false|off|no)$/i.test(env.WELCOME_DM?.trim() ?? "");
}

/**
 * The quick-start links for a server: the link panel channel, the role panel channel and the how-to forum's pinned
 * "Start here" post (falling back to the how-to forum, then the FAQ panel channel). Channel settings are read when
 * the member joins, so a changed setting applies without a restart.
 */
export async function resolveWelcomeLinks(
  guildId: string,
  startHereThread: () => Promise<string | null>,
  env: NodeJS.ProcessEnv = process.env,
): Promise<WelcomeLinks> {
  const thread = await startHereThread().catch(() => null);
  return {
    link: channelUrl(guildId, env.LINK_PANEL_CHANNEL_ID),
    roles: channelUrl(guildId, env.ROLE_PANEL_CHANNEL_ID),
    startHere: channelUrl(guildId, thread) ?? channelUrl(guildId, env.HOW_TO_CHANNEL_ID) ?? channelUrl(guildId, env.FAQ_PANEL_CHANNEL_ID),
  };
}

/** True when at least one quick-start button can be shown; a DM with no buttons is not worth sending. */
export function hasWelcomeLinks(links: WelcomeLinks): boolean {
  return Boolean(links.link || links.roles || links.startHere);
}

const OPT_OUT_NOTE = "-# Joining with another account later? Press the button below on that account and it won't get this DM again.";
const OFF_TEXT = "Done. This account won't get welcome DMs from this server again.";
const ON_TEXT = "Welcome DMs are back on for this account.";
const OFF_LABEL = "Don't send welcome DMs to this account again";
const ON_LABEL = "Turn welcome DMs back on";

function switchRow(optedOut: boolean): ActionRowBuilder<ButtonBuilder> {
  return new ActionRowBuilder<ButtonBuilder>().addComponents(optedOut
    ? new ButtonBuilder().setStyle(ButtonStyle.Secondary).setLabel(ON_LABEL).setCustomId(WELCOME_DM_ON_ID)
    : new ButtonBuilder().setStyle(ButtonStyle.Secondary).setLabel(OFF_LABEL).setCustomId(WELCOME_DM_OFF_ID));
}

/**
 * The DM payload (Components V2). `serverName` is the one dynamic part and sits alone on the title line, which the
 * phrase book translates as the `## Welcome to {0}!` template. Quick-start buttons are link buttons, so they work
 * from a DM without the bot having to look the member up; the opt-out is the only button the bot answers.
 */
export function buildWelcomeDm(serverName: string, links: WelcomeLinks): MessageCreateOptions {
  const lines = ["Here's how to get going:"];
  if (links.link) lines.push("- **Link your character** so the bot and the dashboard know who you are in game.");
  if (links.roles) lines.push("- **Pick your roles** to choose which pings and channels you get.");
  if (links.startHere) lines.push("- **Start here** walks you through everything else.");
  const container = createContainer({ title: `## Welcome to ${serverName}!`, body: lines.join("\n"), color: PANEL_COLORS.accent });
  const quickStart = new ActionRowBuilder<ButtonBuilder>();
  if (links.link) quickStart.addComponents(new ButtonBuilder().setStyle(ButtonStyle.Link).setLabel("Link your character").setEmoji("🔗").setURL(links.link));
  if (links.roles) quickStart.addComponents(new ButtonBuilder().setStyle(ButtonStyle.Link).setLabel("Pick your roles").setEmoji("🎭").setURL(links.roles));
  if (links.startHere) quickStart.addComponents(new ButtonBuilder().setStyle(ButtonStyle.Link).setLabel("Start here").setEmoji("📖").setURL(links.startHere));
  if (quickStart.components.length) container.addActionRowComponents(quickStart);
  container.addTextDisplayComponents((text) => text.setContent(OPT_OUT_NOTE));
  container.addActionRowComponents(switchRow(false));
  return { components: [container], flags: MessageFlags.IsComponentsV2, allowedMentions: { parse: [] } };
}

/**
 * What replaces the DM after a press of the opt-out (or its undo): what changed, and the button to change it back.
 * The quick-start buttons go too; they were for the first look.
 */
export function welcomeDmChoice(optedOut: boolean) {
  const container = createContainer({ body: optedOut ? OFF_TEXT : ON_TEXT, color: PANEL_COLORS.accent });
  container.addActionRowComponents(switchRow(optedOut));
  return { components: [container], flags: MessageFlags.IsComponentsV2 as const, allowedMentions: { parse: [] as [] } };
}
