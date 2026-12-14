import type { MarketHistory, MarketHistoryHour } from "../../infrastructure/http/dashboard/DashboardMarketHistoryClient.js";

/** Width of the text chart in `/market-history`, in characters. */
export const PRICE_CHART_WIDTH = 30;
const BARS = "▁▂▃▄▅▆▇█";

const escape = (text: string) => text.replace(/[*_`~|>\\]/g, "\\$&");
const label = (name: string, grade: number | null) => (grade === null ? escape(name) : `${escape(name)} (grade ${grade})`);

/** Whole Solari with thousands separators, exact for any length: amounts stay strings end to end. */
export function formatSolari(value: string): string {
  return value.replace(/\B(?=(\d{3})+(?!\d))/g, ",");
}

/**
 * Pure: the hourly lows as one line of block characters, oldest on the left. More hours than columns are folded
 * into the lowest of each group, so a dip never disappears. Empty with fewer than two hours.
 */
export function priceSparkline(hours: MarketHistoryHour[], width = PRICE_CHART_WIDTH): string {
  if (hours.length < 2) return "";
  const groups = Math.min(width, hours.length);
  const columns: bigint[] = [];
  for (let column = 0; column < groups; column += 1) {
    const start = Math.floor((column * hours.length) / groups);
    const end = Math.floor(((column + 1) * hours.length) / groups);
    let low = BigInt(hours[start]!.lowest);
    for (let index = start + 1; index < end; index += 1) {
      const price = BigInt(hours[index]!.lowest);
      if (price < low) low = price;
    }
    columns.push(low);
  }
  let min = columns[0]!, max = columns[0]!;
  for (const price of columns) {
    if (price < min) min = price;
    if (price > max) max = price;
  }
  const span = max - min;
  const top = BigInt(BARS.length - 1);
  return columns.map((price) => BARS[span === 0n ? 3 : Number(((price - min) * top) / span)]).join("");
}

function change(percent: number | null): string {
  if (percent === null) return "";
  if (percent === 0) return " (no change)";
  return percent > 0 ? ` (📈 +${percent}%)` : ` (📉 ${percent}%)`;
}

/** The `/market-history` body in English; the bot's translator turns each line into the member's language. */
export function priceHistoryBody(reading: MarketHistory): string {
  if (reading.status === "limited") return "Too many price lookups. Try again in a minute.";
  if (reading.status === "unavailable") return "Market prices are unavailable right now. Please try again shortly.";
  if (reading.status === "not-found") return "No market listing matches that search. Try part of the item's name, or `/market` to browse.";
  // Narrowed by hand: the bot still compiles without strictNullChecks, which cannot narrow on `status`.
  const ok = reading as Extract<MarketHistory, { status: "ok" }>;
  const lines = [`### ${label(ok.item.name, ok.item.grade)}`];
  lines.push(ok.item.lowestPrice === null
    ? "💰 No sell orders right now"
    : `💰 Lowest asking price now: **${formatSolari(ok.item.lowestPrice)} Solari**${ok.item.units ? ` · ${formatSolari(ok.item.units)} in stock` : ""}`);
  if (ok.summary) {
    lines.push(`📊 Last 5 days: low **${formatSolari(ok.summary.low)}**, high **${formatSolari(ok.summary.high)}**`);
    lines.push(`↔️ ${formatSolari(ok.summary.first)} → ${formatSolari(ok.summary.last)} Solari${change(ok.summary.changePercent)}`);
    lines.push(`\`${priceSparkline(ok.hours)}\``);
    lines.push(`-# Lowest observed asking price per hour, ${ok.hours.length} hours observed. Hours without a reading are skipped.`);
  } else {
    lines.push("-# Not enough price history yet. The dashboard records prices every 10 minutes, so check back later.");
  }
  if (ok.others.length) lines.push(`-# Also matched: ${ok.others.map((other) => label(other.name, other.grade)).join(", ")}`);
  lines.push(`-# Plan and set price alerts: ${ok.url}`);
  return lines.join("\n");
}
