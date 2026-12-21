import type { FactionSplit } from "../../../infrastructure/http/dashboard/DashboardFactionsClient.js";

const CELLS = 20;
const SIDES = [
  { key: "atreides", cell: "🟩" },
  { key: "unaligned", cell: "⬜" },
  { key: "harkonnen", cell: "🟥" },
] as const;

type Counts = Pick<FactionSplit, "atreides" | "harkonnen" | "unaligned">;

/** Whole-number parts of `size` (largest remainder): Atreides, neutral, Harkonnen. */
function split(counts: Counts, size: number): [number, number, number] {
  const total = counts.atreides + counts.unaligned + counts.harkonnen;
  if (total <= 0) return [0, 0, 0];
  const raw = SIDES.map(({ key }) => (counts[key] / total) * size);
  const parts = raw.map(Math.floor);
  let left = size - parts.reduce((sum, value) => sum + value, 0);
  for (const { index } of raw.map((value, index) => ({ index, rest: value - Math.floor(value) })).sort((a, b) => b.rest - a.rest)) {
    if (left-- <= 0) break;
    parts[index]! += 1;
  }
  return parts as [number, number, number];
}

/** Shares that add up to 100. */
export function factionPercents(counts: Counts): [number, number, number] {
  return split(counts, 100);
}

/** One line of 20 squares: green Atreides on the left, white neutral in the middle, red Harkonnen on the right. */
export function factionBar(counts: Counts): string {
  const cells = split(counts, CELLS);
  if (cells.every((value) => value === 0)) return "⬛".repeat(CELLS);
  return SIDES.map(({ cell }, index) => cell.repeat(cells[index]!)).join("");
}

/** The body of `/factions`. English; the bot's catalog translates it for the member. */
export function factionBody(data: FactionSplit): string {
  const [atreides, neutral, harkonnen] = factionPercents(data);
  const total = data.atreides + data.unaligned + data.harkonnen;
  const lines = [
    factionBar(data),
    "",
    `🟢 Atreides: **${data.atreides}** (${atreides}%)`,
    `⚪ Neutral: **${data.unaligned}** (${neutral}%)`,
    `🔴 Harkonnen: **${data.harkonnen}** (${harkonnen}%)`,
    "",
    `-# ${total} characters, counted by faction reputation · updated <t:${Math.floor(data.fetchedAt / 1000)}:R>`,
  ];
  if (data.unknown > 0) lines.push(`-# ${data.unknown} characters could not be read.`);
  return lines.join("\n");
}
