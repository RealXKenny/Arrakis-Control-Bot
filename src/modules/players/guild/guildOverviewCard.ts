import { escapeMarkdown } from "discord.js";

import type { GuildOverview } from "../../../infrastructure/http/dashboard/DashboardGuildOverviewClient.js";
import { formatSolaris } from "../bank/bankCard.js";

/**
 * Text for `/guild` (#69). Pure, so every case is unit-tested without Discord. Each line is its own phrase (see
 * `botPhraseRows`), so the interaction localization puts the reply in the member's language; names, numbers and times
 * fill the `{n}` slots and are never translated.
 */
const at = (ms: number, style: "f" | "R") => `<t:${Math.floor(ms / 1000)}:${style}>`;
const UNAVAILABLE = "unavailable right now";

export function guildOverviewBody(view: GuildOverview): string {
  if (!view.guild) return `You are not in a guild yet. Browse guilds that are recruiting on the dashboard: ${view.url}`;
  const guild = view.guild;
  const name = escapeMarkdown(guild.name);
  const lines = [guild.faction ? `**${name}** · ${escapeMarkdown(guild.faction)} · ${guild.members} members` : `**${name}** · ${guild.members} members`, ""];

  if (!view.online) lines.push(`**Online now:** ${UNAVAILABLE}`);
  else if (!view.online.count) lines.push("**Online now:** nobody");
  else {
    lines.push(`**Online now:** ${view.online.count} of ${guild.members}`);
    const more = view.online.count - view.online.names.length;
    const names = view.online.names.map((entry) => escapeMarkdown(entry)).join(", ");
    if (names) lines.push(more > 0 ? `-# ${names} +${more}` : `-# ${names}`);
  }

  if (!view.bankOpen) lines.push("**Guild bank:** closed");
  else if (!view.bank) lines.push(`**Guild bank:** ${UNAVAILABLE}`);
  else lines.push(`**Guild bank:** ${formatSolaris(view.bank.solaris)} Solaris and ${view.bank.items} items`);

  if (!view.war) lines.push(`**Guild wars this week:** ${UNAVAILABLE}`);
  else if (view.war.rank === null) lines.push("**Guild wars this week:** no kills recorded yet");
  else lines.push(`**Guild wars this week:** rank ${view.war.rank} of ${view.war.guilds} · ${view.war.kills} kills, ${view.war.deaths} deaths`);

  lines.push("", "**Next operations:**");
  if (!view.operations.length) lines.push("None scheduled. Plan one on the dashboard's Guild page.");
  for (const operation of view.operations) {
    lines.push(`• ${escapeMarkdown(operation.title)} · ${at(operation.startsAt, "f")} · ${operation.signedUp}/${operation.seats} signed up`);
  }
  lines.push("", `-# Your guild on the dashboard: ${view.url}`);
  return lines.join("\n");
}

/** Readable text for a dashboard refusal of `/guild`; unknown codes show the dashboard's own reason. */
export function guildOverviewRefusalText(code: string, reason: string): string {
  switch (code) {
    case "NOT_LINKED":
      return "Link your game character with the player link panel first, then try again.";
    case "RESTRICTED":
      return "Your dashboard access is restricted, so your guild cannot be shown.";
    case "WRONG_GUILD":
      return "Guilds are only shown on the community server.";
    default:
      return reason;
  }
}
