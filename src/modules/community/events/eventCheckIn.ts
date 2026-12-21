import { ActionRowBuilder, ButtonBuilder, ButtonStyle, type MessageCreateOptions, type MessageEditOptions } from "discord.js";

import type { EventCheckInResult, OpenCheckIn } from "../../../infrastructure/http/dashboard/DashboardEventsClient.js";

/**
 * Event check-in (#105, April 2027 roadmap): pure parts.
 *
 * At a dashboard community event's start time the bot posts a Check in button in `EVENT_CHECK_IN_CHANNEL_ID`. Members
 * who signed up for the event on the dashboard (or with the Join button) press it within 30 minutes to be marked
 * present; the dashboard keeps attendance and an administrator pays the attendance reward there. The custom id is
 * `event-checkin:<event id>`.
 */
const EVENT_CHECK_IN_PREFIX = "event-checkin:";
const CUSTOM_ID = /^event-checkin:([a-z0-9][a-z0-9-]{0,79})$/;

function checkInButtonId(eventId: string): string {
  return `${EVENT_CHECK_IN_PREFIX}${eventId}`;
}

function parseCheckInId(customId: string): string | null {
  return CUSTOM_ID.exec(customId)?.[1] ?? null;
}

const escape = (text: string): string => text.replace(/[*_`~|>\\[\]]/g, "\\$&").replace(/@/g, "@\u200b");
const unix = (iso: string | Date): number => Math.floor(new Date(iso).getTime() / 1000);

/**
 * The check-in post. Open: the event, when check-in closes and the Check in button (plus the event's page when the
 * dashboard has a public URL). Closed: the same post with the button disabled. Nobody is pinged. `translate` puts the
 * text in the server's language.
 */
function buildCheckInMessage(
  event: Pick<OpenCheckIn, "id" | "title" | "closesAt" | "url">,
  open: boolean,
  translate: (text: string) => string = (text) => text,
): MessageCreateOptions & MessageEditOptions {
  const lines = open
    ? [
      `## ✅ Check in: ${escape(event.title)}`,
      "The event has started. If you signed up, press **Check in** to be counted as present.",
      `Check-in closes <t:${unix(event.closesAt)}:R>.`,
    ]
    : [`## Check-in closed: ${escape(event.title)}`, "Check-in for this event has ended. Staff can still mark attendance on the dashboard."];
  const row = new ActionRowBuilder<ButtonBuilder>().addComponents(
    new ButtonBuilder().setCustomId(checkInButtonId(event.id)).setLabel(translate("Check in")).setStyle(ButtonStyle.Success).setDisabled(!open),
  );
  if (event.url) row.addComponents(new ButtonBuilder().setStyle(ButtonStyle.Link).setLabel(translate("Event page")).setURL(event.url));
  // Channel posts are not interaction replies, so they are not localized on the way out: translate them here, in the
  // server's language, like the daily tip.
  return { content: lines.map(translate).join("\n"), components: [row], allowedMentions: { parse: [] } };
}

const solari = (value: string): string => value.replace(/\B(?=(\d{3})+(?!\d))/g, ",");

/** The private answer to a press, in English; the bot's interaction localization translates it. */
function formatCheckInReply(result: EventCheckInResult): string {
  const title = escape(result.event.title);
  const reward = result.event.attendeeSolaris !== "0"
    ? ` The attendance reward (${solari(result.event.attendeeSolaris)} Solaris) is paid into your player bank when staff pay attendees.`
    : "";
  switch (result.outcome) {
    case "checked-in": return `✅ You're checked in to **${title}**.${reward}`;
    case "already": return `You're already counted as present at **${title}**.${reward}`;
    case "not-signed-up": return `You didn't sign up for **${title}**, so check-in can't count you. Ask staff if you think this is wrong.`;
    case "full": return `The attendance list for **${title}** is full, so you could not be counted. Ask staff to mark you.`;
    case "not-open": return `Check-in for **${title}** opens <t:${unix(result.event.opensAt)}:R>.`;
    case "closed": return `Check-in for **${title}** has ended. Ask staff if you attended.`;
  }
}

/** `EVENT_CHECK_IN_CHANNEL_ID`: where check-in buttons are posted. Empty or `off` turns check-in posts off. */
function loadCheckInChannel(env: NodeJS.ProcessEnv = process.env): string | null {
  const value = env.EVENT_CHECK_IN_CHANNEL_ID?.trim() ?? "";
  if (!value || value.toLowerCase() === "off") return null;
  if (!/^\d{17,20}$/.test(value)) throw new Error("EVENT_CHECK_IN_CHANNEL_ID must be a channel ID, or empty/off.");
  return value;
}

export { EVENT_CHECK_IN_PREFIX, buildCheckInMessage, checkInButtonId, formatCheckInReply, loadCheckInChannel, parseCheckInId };
