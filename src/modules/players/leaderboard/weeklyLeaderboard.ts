import { escapeMarkdown } from "discord.js";

import type { GuildWarsBoard, GuildWarWinner, WeeklyBoard, WeeklyPayment, WeeklySnapshot, WeeklyStanding, WeeklyWinner } from "../../../infrastructure/http/dashboard/DashboardWeeklyClient.js";
import { truncateDiscordText } from "../../../shared/discord/discordLimits.js";

/**
 * The weekly race section of `/leaderboard` and the live posts: this week's top three and last week's winners with
 * their prize and whether it was paid. The dashboard runs the races and pays the prizes; this only formats its feed.
 * Solaris and dungeon prizes are paid in the game once the winner logs out; PvP and playtime prizes go to the winner's
 * player bank on the dashboard, where the winner collects them.
 */
export type WeeklyKind = "solaris" | "dungeons" | "pvp" | "playtime";
const MEDALS = ["🥇", "🥈", "🥉"];
/** The dashboard counts the bank, carried coins and coins at owned bases, and re-reads online players every 30 seconds. */
const SOLARIS_COUNTING = "-# Banked, carried and base-stored Solaris all count, and players in the game are checked every 30 seconds.";
const PAYMENT: Record<WeeklyPayment, string> = { paid: "paid", waiting: "pays when they log out", checking: "being checked" };
const BANK_PAYMENT: Record<WeeklyPayment, string> = { paid: "in their bank", waiting: "not collected yet", checking: "being checked" };
const paidToBank = (kind: WeeklyKind) => kind === "pvp" || kind === "playtime";
const TITLES: Record<WeeklyKind, string> = {
  solaris: "Most Solaris earned this week",
  dungeons: "Most dungeon runs this week",
  pvp: "Most PvP kills this week",
  playtime: "Most time played this week",
};
const EMPTY: Record<WeeklyKind, string> = {
  solaris: "No gains yet this week.",
  dungeons: "No dungeon runs yet this week.",
  pvp: "No PvP kills yet this week.",
  playtime: "No playtime recorded yet this week.",
};
/** How each race counts, under its standings. */
const NOTES: Partial<Record<WeeklyKind, string>> = {
  solaris: SOLARIS_COUNTING,
  pvp: "-# Only kills of other players count. Prizes go to the winner's player bank on the dashboard.",
  playtime: "-# Playtime usually updates when a character logs out. Prizes go to the winner's player bank on the dashboard.",
};

const digits = (value: string) => value.replace(/\B(?=(\d{3})+(?!\d))/g, ",");
const who = (entry: WeeklyStanding) => escapeMarkdown(truncateDiscordText((entry.name ?? "Unknown character").replace(/\p{Cc}/gu, " "), 32, "…"));
const medal = (rank: number) => MEDALS[rank - 1] ?? `**${rank}.**`;

function hours(seconds: number): string {
  const minutes = Math.floor(Math.max(0, seconds) / 60);
  return `${Math.floor(minutes / 60).toLocaleString("en-US")}h ${minutes % 60}m`;
}

function score(entry: WeeklyStanding, kind: WeeklyKind): string {
  if (kind === "dungeons") return `${(entry.runs ?? 0).toLocaleString()} run${entry.runs === 1 ? "" : "s"}`;
  if (kind === "pvp") return `${(entry.kills ?? 0).toLocaleString("en-US")} kill${entry.kills === 1 ? "" : "s"}`;
  if (kind === "playtime") return hours(entry.seconds ?? 0);
  return `+${digits(entry.gain ?? "0")}`;
}

/** One winner line, as in the weekly section and the recap post. */
export function formatWinnerLine(winner: WeeklyWinner, kind: WeeklyKind, withPayment = true): string {
  const status = paidToBank(kind) ? BANK_PAYMENT : PAYMENT;
  const prize = BigInt(winner.prize) > 0n ? ` · won **${digits(winner.prize)}** Solaris${withPayment && winner.payment ? ` (${status[winner.payment]})` : ""}` : "";
  return `${medal(winner.rank)} ${who(winner)} — ${score(winner, kind)}${prize}`;
}

export function formatWeeklySection(board: WeeklyBoard | null, kind: WeeklyKind): string | null {
  if (!board) return null;
  const lines: string[] = [];
  const title = TITLES[kind];
  const ends = board.endsAt > 0 ? ` · ends <t:${Math.floor(board.endsAt / 1_000)}:R>` : "";
  lines.push(`### ${title}`);
  if (board.standings.length) {
    lines.push(
      ...board.standings.slice(0, 3).map((entry, index) => {
        const prize = board.prizes[index] ? ` · prize ${digits(board.prizes[index]!)} Solaris` : "";
        return `${medal(entry.rank)} ${who(entry)} — **${score(entry, kind)}**${prize}`;
      }),
    );
  } else {
    lines.push(EMPTY[kind]);
  }
  lines.push(`-# Weekly race${ends}${board.prizes.length ? "" : " · no prizes set"}`);
  if (NOTES[kind]) lines.push(NOTES[kind]!);
  const winners = board.last?.winners.filter((winner) => winner.rank <= 3) ?? [];
  if (board.last && winners.length) {
    lines.push(`**Last week's winners** · week of ${board.last.weekId}`);
    for (const winner of winners) lines.push(formatWinnerLine(winner, kind));
  }
  return lines.join("\n");
}

const guildName = (value: string) => escapeMarkdown(truncateDiscordText(value.replace(/\p{Cc}/gu, " "), 32, "…"));
const count = (value: number, one: string, many: string) => `${value.toLocaleString("en-US")} ${value === 1 ? one : many}`;
const kd = (kills: number, deaths: number) => (deaths === 0 ? kills : kills / deaths).toFixed(2);

/** One guild's line on the scoreboard and in the results post. */
export function formatGuildWinnerLine(winner: GuildWarWinner): string {
  return `${medal(winner.rank)} **${guildName(winner.guild)}** — ${count(winner.kills, "kill", "kills")} · ${count(winner.deaths, "death", "deaths")}`;
}

/**
 * The guild wars section under the PvP board: this week's top five guilds with K/D and top fighter, the three biggest
 * rivalries and last week's top guilds. The dashboard keeps the scoreboard; this only formats its feed.
 */
export function formatGuildWarsSection(board: GuildWarsBoard | null): string | null {
  if (!board) return null;
  const ends = board.endsAt > 0 ? ` · ends <t:${Math.floor(board.endsAt / 1_000)}:R>` : "";
  const lines = ["### Guild wars this week"];
  if (board.standings.length) {
    lines.push(
      ...board.standings.slice(0, 5).map((entry) => {
        const mvp = entry.mvp ? ` · top fighter ${who({ rank: entry.rank, name: entry.mvp })}` : "";
        return `${medal(entry.rank)} **${guildName(entry.guild)}** — **${count(entry.kills, "kill", "kills")}** · ${count(entry.deaths, "death", "deaths")} · K/D ${kd(entry.kills, entry.deaths)}${mvp}`;
      }),
    );
  } else {
    lines.push("No guild PvP yet this week.");
  }
  if (board.rivalries.length) {
    lines.push("**Rivalries**");
    lines.push(...board.rivalries.slice(0, 3).map((rivalry) => `⚔️ ${guildName(rivalry.guilds[0])} **${rivalry.kills[0]}–${rivalry.kills[1]}** ${guildName(rivalry.guilds[1])}`));
  }
  lines.push(`-# Guild vs guild${ends} · every member's PvP kills and deaths count for their guild`);
  const winners = board.last?.winners.filter((winner) => winner.rank <= 3) ?? [];
  if (board.last && winners.length) {
    lines.push(`**Last week's top guilds** · week of ${board.last.weekId}`);
    lines.push(...winners.map(formatGuildWinnerLine));
  }
  return lines.join("\n");
}

/** The weekly section of one board from the feed; the PvP board also carries the guild wars scoreboard. */
export function formatWeeklyFeedSection(snapshot: WeeklySnapshot | null | undefined, kind: WeeklyKind): string | null {
  if (!snapshot) return null;
  const sections = [formatWeeklySection(snapshot[kind] ?? null, kind), kind === "pvp" ? formatGuildWarsSection(snapshot.guildWars ?? null) : null].filter((section): section is string => Boolean(section));
  return sections.length ? sections.join("\n\n") : null;
}
