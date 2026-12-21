import { escapeMarkdown } from "discord.js";

import type { MarketSuggestion, MarketWatch, MarketWatchAdded, MarketWatchList, MarketWatchRemoved } from "../../infrastructure/http/dashboard/DashboardMarketWatchClient.js";
import { formatSolaris } from "../players/bank/bankCard.js";

/**
 * Text and autocomplete choices for `/market-watch` (#74). Pure, so every case is unit-tested without Discord. Each
 * line is its own phrase (see `botPhraseRows`), so the interaction localization puts the reply in the member's
 * language; item names, prices and links fill the `{n}` slots and are never translated.
 */

/** Separates a template ID from a grade in an autocomplete value. Template IDs never contain it (`[\w./:-]`). */
const GRADE_MARK = "@";
const TEMPLATE_ID = /^[\w./:-]{1,128}$/;
const CHOICE_MAX = 100;

export function cooldownLabel(minutes: number): string {
  if (minutes === 15) return "15 minutes";
  if (minutes === 60) return "1 hour";
  if (minutes === 240) return "4 hours";
  if (minutes === 1440) return "1 day";
  return `${minutes} minutes`;
}

export function watchName(watch: Pick<MarketWatch, "name" | "grade">): string {
  const name = escapeMarkdown(watch.name);
  return watch.grade === null ? `**${name}**` : `**${name}** (grade ${watch.grade})`;
}

/** "below 900 · above 2,500": the thresholds a watch alerts on. */
export function thresholdText(watch: Pick<MarketWatch, "below" | "above">): string {
  const parts: string[] = [];
  if (watch.below !== null) parts.push(`at or below ${formatSolaris(watch.below)}`);
  if (watch.above !== null) parts.push(`at or above ${formatSolaris(watch.above)}`);
  return parts.length ? parts.join(" or ") : "no alert price";
}

/**
 * One line per threshold shape, so each is a whole phrase the localization can match: a threshold sentence passed as
 * a value would stay English, because values are only translated when they are exact phrases.
 */
function watchLine(watch: MarketWatch): string {
  const name = watchName(watch);
  const every = cooldownLabel(watch.cooldownMinutes);
  if (watch.below !== null && watch.above !== null) return `• ${name} · at or below ${formatSolaris(watch.below)} or at or above ${formatSolaris(watch.above)} Solaris · every ${every} at most`;
  if (watch.below !== null) return `• ${name} · at or below ${formatSolaris(watch.below)} Solaris · every ${every} at most`;
  if (watch.above !== null) return `• ${name} · at or above ${formatSolaris(watch.above)} Solaris · every ${every} at most`;
  return `• ${name} · no alert price`;
}

function alertLine(watch: MarketWatch): string {
  const every = cooldownLabel(watch.cooldownMinutes);
  if (watch.below !== null && watch.above !== null) return `**Alert:** at or below ${formatSolaris(watch.below)} or at or above ${formatSolaris(watch.above)} Solaris, at most every ${every}`;
  if (watch.below !== null) return `**Alert:** at or below ${formatSolaris(watch.below)} Solaris, at most every ${every}`;
  if (watch.above !== null) return `**Alert:** at or above ${formatSolaris(watch.above)} Solaris, at most every ${every}`;
  return "**Alert:** no alert price";
}

function dmLine(dmAlerts: boolean): string {
  return dmAlerts
    ? "-# Price alerts are sent to you by DM. The dashboard checks prices about every 10 minutes."
    : "-# Price alert DMs are turned off. Turn them on in the market planner to be told when a price is reached.";
}

export function watchListBody(list: MarketWatchList): string {
  if (!list.watches.length) return ["You are not watching any market items yet. Add one with /market-watch add.", "", `-# Your market planner: ${list.url}`].join("\n");
  return [
    `**Watching ${list.watches.length} of ${list.limit} items**`,
    ...list.watches.map(watchLine),
    "",
    dmLine(list.dmAlerts),
    `-# Your market planner: ${list.url}`,
  ].join("\n");
}

export function watchAddedBody(added: MarketWatchAdded): string {
  const lines = [
    added.updated ? `Updated your watch on ${watchName(added.watch)}.` : `Now watching ${watchName(added.watch)}.`,
    alertLine(added.watch),
    added.lowestPrice === null ? "**Lowest asking price now:** no listings" : `**Lowest asking price now:** ${formatSolaris(added.lowestPrice)} Solaris`,
    `**Watching:** ${added.count} of ${added.limit} items`,
    "",
    dmLine(added.dmAlerts),
    `-# Your market planner: ${added.url}`,
  ];
  return lines.join("\n");
}

export function watchRemovedBody(removed: MarketWatchRemoved): string {
  return [`Stopped watching ${watchName(removed.removed)}.`, `**Watching:** ${removed.count} of ${removed.limit} items`, "", `-# Your market planner: ${removed.url}`].join("\n");
}

/** Readable text for a dashboard refusal of `/market-watch`; unknown codes show the dashboard's own reason. */
export function marketWatchRefusalText(code: string, reason: string): string {
  switch (code) {
    case "NOT_FOUND":
      return "No market item or watch matches that. Pick one of the suggestions while typing.";
    case "NO_THRESHOLD":
      return "Set a price to alert at: below, above, or both.";
    case "INVALID_THRESHOLD":
      return "The below price must be lower than the above price.";
    case "WATCH_LIMIT":
      return "Your watchlist is full. Remove a watch with /market-watch remove first.";
    case "PLANNER_CONFLICT":
      return "Your market planner was changed on the dashboard at the same moment. Please try again.";
    case "RESTRICTED":
      return "Your dashboard access is restricted, so market alerts cannot be changed.";
    case "WRONG_GUILD":
      return "Market alerts are only available on the community server.";
    case "RATE_LIMITED":
      return "You are going too fast. Try again in a moment.";
    default:
      return reason;
  }
}

/**
 * Autocomplete value for an exchange item: the template ID, with `@grade` when the listing is for one grade, so the
 * watch is for exactly the row the member picked. Falls back to the item's name when the ID is too long for Discord.
 */
export function suggestionValue(item: MarketSuggestion): string | null {
  const value = item.grade === null ? item.templateId : `${item.templateId}${GRADE_MARK}${item.grade}`;
  if (value.length <= CHOICE_MAX) return value;
  return item.name.length <= CHOICE_MAX ? item.name : null;
}

export function suggestionChoices(items: readonly MarketSuggestion[]): Array<{ name: string; value: string }> {
  return items.flatMap((item) => {
    const value = suggestionValue(item);
    if (!value) return [];
    const label = item.grade === null ? item.name : `${item.name} (grade ${item.grade})`;
    const price = item.lowestPrice === null ? "" : ` · from ${formatSolaris(item.lowestPrice)}`;
    return [{ name: `${label}${price}`.slice(0, CHOICE_MAX), value }];
  }).slice(0, 25);
}

/** The member's own watches for `/market-watch remove`, filtered by what they typed. Values are watch IDs. */
export function watchChoices(watches: readonly MarketWatch[], typed: string): Array<{ name: string; value: string }> {
  const needle = typed.trim().toLowerCase();
  return watches
    .filter((watch) => !needle || watch.name.toLowerCase().includes(needle) || watch.templateId.toLowerCase().includes(needle))
    .slice(0, 25)
    .map((watch) => ({ name: `${watch.grade === null ? watch.name : `${watch.name} (grade ${watch.grade})`} · ${thresholdText(watch)}`.slice(0, CHOICE_MAX), value: watch.id }));
}

/**
 * Splits the `item` option back into what the dashboard needs. A picked suggestion carries `templateId@grade`; typed
 * text is sent as written (the dashboard only accepts an exact name or template ID). An explicit `grade` option wins.
 */
export function parseItemOption(value: string, gradeOption: number | null): { item: string; grade: number | null } {
  const text = value.trim();
  const mark = text.lastIndexOf(GRADE_MARK);
  if (mark > 0) {
    const id = text.slice(0, mark);
    const grade = text.slice(mark + 1);
    if (TEMPLATE_ID.test(id) && /^\d{1,2}$/.test(grade)) return { item: id, grade: gradeOption ?? Number(grade) };
  }
  return { item: text, grade: gradeOption };
}
