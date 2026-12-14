import { ActionRowBuilder, ButtonBuilder, ButtonStyle } from "discord.js";
import type { EventRsvpAction, EventRsvpResult } from "../../../infrastructure/http/dashboard/DashboardEventsClient.js";

/**
 * Join / Leave / My status buttons under a dashboard community event post (the dashboard posts it with this bot's
 * token, so Discord sends the presses here), and the Leave button on event reminder DMs. The custom ID matches the
 * dashboard's `EVENT_RSVP_PREFIX`: `event-rsvp:<join|leave|status>:<event id>`.
 */
const EVENT_RSVP_PREFIX = "event-rsvp:";
const CUSTOM_ID = /^event-rsvp:(join|leave|status):([a-z0-9][a-z0-9-]{0,79})$/;

function parseRsvpId(customId: string): { action: EventRsvpAction; eventId: string } | null {
  const match = CUSTOM_ID.exec(customId);
  return match ? { action: match[1] as EventRsvpAction, eventId: match[2]! } : null;
}

function rsvpButtonId(action: EventRsvpAction, eventId: string): string {
  return `${EVENT_RSVP_PREFIX}${action}:${eventId}`;
}

const escape = (text: string): string => text.replace(/[*_`~|>\\]/g, "\\$&");

/** The private answer to a button press, in English; the bot's interaction localization translates it. */
function formatRsvpReply(result: EventRsvpResult): string {
  const title = escape(result.event.title);
  const { registration } = result;
  const lines: string[] = [];
  const status = registration.status;
  switch (result.outcome) {
    case "joined":
      lines.push(`✅ You're going to **${title}**.`);
      break;
    case "waiting":
      lines.push(`⏳ **${title}** is full, so you're on the waiting list at position ${registration.waitlistPosition ?? registration.waiting}. You move up automatically when a seat opens.`);
      break;
    case "left":
      lines.push(`👋 You left **${title}**.`);
      break;
    case "closed":
      lines.push(`Sign-ups for **${title}** are closed.`);
      break;
    case "full":
      lines.push(`**${title}** and its waiting list are full.`);
      break;
    default:
      if (status === "registered") lines.push(`✅ You're going to **${title}**.`);
      else if (status === "waiting") lines.push(`⏳ You're on the waiting list for **${title}** at position ${registration.waitlistPosition ?? registration.waiting}.`);
      else lines.push(registration.open ? `You haven't signed up for **${title}** yet. Press Join to sign up.` : `You aren't signed up for **${title}**.`);
  }
  if (result.event.startsAt) lines.push(`Starts <t:${Math.floor(Date.parse(result.event.startsAt) / 1000)}:F> (<t:${Math.floor(Date.parse(result.event.startsAt) / 1000)}:R>).`);
  lines.push(`Going: ${registration.registered}/${registration.capacity} · Waiting list: ${registration.waiting}`);
  if (status === "registered" || status === "waiting") lines.push("-# You get a DM reminder before it starts. It counts the same as signing up on the dashboard.");
  return lines.join("\n").slice(0, 2000);
}

/** Calendar and dashboard links under the answer, while the member is signed up or the event is open. */
function rsvpLinkRow(result: EventRsvpResult): ActionRowBuilder<ButtonBuilder>[] {
  const buttons: ButtonBuilder[] = [];
  if (result.event.calendar && (result.registration.status || result.registration.open)) {
    buttons.push(new ButtonBuilder().setStyle(ButtonStyle.Link).setLabel("Google Calendar").setURL(result.event.calendar.google));
    buttons.push(new ButtonBuilder().setStyle(ButtonStyle.Link).setLabel("Apple / Outlook (.ics)").setURL(result.event.calendar.ics));
  }
  if (result.event.url) buttons.push(new ButtonBuilder().setStyle(ButtonStyle.Link).setLabel("View event").setURL(result.event.url));
  return buttons.length ? [new ActionRowBuilder<ButtonBuilder>().addComponents(buttons)] : [];
}

export { EVENT_RSVP_PREFIX, formatRsvpReply, parseRsvpId, rsvpButtonId, rsvpLinkRow };
