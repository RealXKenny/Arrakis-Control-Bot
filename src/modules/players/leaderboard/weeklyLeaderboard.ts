import { escapeMarkdown } from "discord.js";

import type { WeeklyBoard, WeeklyPayment, WeeklyStanding, WeeklyWinner } from "../../../infrastructure/http/dashboard/DashboardWeeklyClient";
import { truncateDiscordText } from "../../../shared/discord/discordLimits";

/**
 * The weekly race section of `/leaderboard`: this week's top three and last week's winners with their prize and
 * whether it was paid. The dashboard runs both races and pays the prizes; this only formats its feed.
 */
const MEDALS = ["🥇", "🥈", "🥉"];
/** The dashboard counts the bank, carried coins and coins at owned bases, and re-reads online players every 30 seconds. */
const SOLARIS_COUNTING = "-# Banked, carried and base-stored Solaris all count, and players in the game are checked every 30 seconds.";
const PAYMENT: Record<WeeklyPayment, string> = { paid: "paid", waiting: "pays when they log out", checking: "being checked" };

const digits = (value: string) => value.replace(/\B(?=(\d{3})+(?!\d))/g, ",");
const who = (entry: WeeklyStanding) => escapeMarkdown(truncateDiscordText((entry.name ?? "Unknown character").replace(/\p{Cc}/gu, " "), 32, "…"));
const medal = (rank: number) => MEDALS[rank - 1] ?? `**${rank}.**`;

function score(entry: WeeklyStanding, kind: "solaris" | "dungeons"): string {
  if (kind === "dungeons") return `${(entry.runs ?? 0).toLocaleString()} run${entry.runs === 1 ? "" : "s"}`;
  return `+${digits(entry.gain ?? "0")}`;
}

/** One winner line, as in the weekly section and the recap post. */
export function formatWinnerLine(winner: WeeklyWinner, kind: "solaris" | "dungeons", withPayment = true): string {
  const prize = BigInt(winner.prize) > 0n ? ` · won **${digits(winner.prize)}** Solaris${withPayment && winner.payment ? ` (${PAYMENT[winner.payment]})` : ""}` : "";
  return `${medal(winner.rank)} ${who(winner)} — ${score(winner, kind)}${prize}`;
}

export function formatWeeklySection(board: WeeklyBoard | null, kind: "solaris" | "dungeons"): string | null {
  if (!board) return null;
  const lines: string[] = [];
  const title = kind === "dungeons" ? "Most dungeon runs this week" : "Most Solaris earned this week";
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
    lines.push(kind === "dungeons" ? "No dungeon runs yet this week." : "No gains yet this week.");
  }
  lines.push(`-# Weekly race${ends}${board.prizes.length ? "" : " · no prizes set"}`);
  if (kind === "solaris") lines.push(SOLARIS_COUNTING);
  const winners = board.last?.winners.filter((winner) => winner.rank <= 3) ?? [];
  if (board.last && winners.length) {
    lines.push(`**Last week's winners** · week of ${board.last.weekId}`);
    for (const winner of winners) lines.push(formatWinnerLine(winner, kind));
  }
  return lines.join("\n");
}
