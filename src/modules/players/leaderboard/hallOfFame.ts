import { escapeMarkdown } from "discord.js";

import type { HallChampion, HallOfFame, HallWinner } from "../../../infrastructure/http/dashboard/DashboardHallOfFameClient.js";
import { truncateDiscordText } from "../../../shared/discord/discordLimits.js";

/** `/leaderboard halloffame`: the most weekly wins and the last few weeks' winners, from the dashboard. */
const MEDALS = ["🥇", "🥈", "🥉"];
const RECENT_WEEKS = 4;

const digits = (value: string): string => value.replace(/\B(?=(\d{3})+(?!\d))/g, ",");
const who = (value: string | null): string => escapeMarkdown(truncateDiscordText((value ?? "Unknown character").replace(/\p{Cc}/gu, " "), 32, "…"));

function championLines(champions: HallChampion[]): string[] {
  if (!champions.length) return ["No winners yet."];
  return champions.map((champion, index) => `${MEDALS[index] ?? `**${index + 1}.**`} ${who(champion.name)} — wins: **${champion.wins}** · podiums: ${champion.podiums}`);
}

const winnerScore = (winner: HallWinner, kind: "solaris" | "dungeons"): string =>
  kind === "solaris" ? `+${digits(winner.gain ?? "0")}` : (winner.runs ?? 0).toLocaleString("en-US");

function formatHallOfFame(hall: HallOfFame): string {
  if (!hall.weeks.length) return "No weekly race has closed with a winner yet. Winners appear here after the first week ends.";
  const lines = ["### 💰 Most Solaris race wins", ...championLines(hall.champions.solaris), "", "### 🗡️ Most dungeon runs race wins", ...championLines(hall.champions.dungeons), "", "### Recent weeks"];
  for (const week of hall.weeks.slice(0, RECENT_WEEKS)) {
    const solaris = week.solaris.find((winner) => winner.place === 1);
    const dungeons = week.dungeons.find((winner) => winner.place === 1);
    const parts = [
      ...(solaris ? [`💰 ${who(solaris.name)} (${winnerScore(solaris, "solaris")})`] : []),
      ...(dungeons ? [`🗡️ ${who(dungeons.name)} (${winnerScore(dungeons, "dungeons")})`] : []),
    ];
    lines.push(`**Week of ${week.weekId}** — ${parts.join(" · ")}`);
  }
  lines.push("-# The last eight weeks are kept. The dashboard's Hall of fame page has every podium.");
  return lines.join("\n");
}

export { formatHallOfFame };
