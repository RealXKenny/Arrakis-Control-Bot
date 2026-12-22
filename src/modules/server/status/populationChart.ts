import { easternDayAndHour, easternStamp } from "../../../shared/time/eastern.js";
import { AttachmentBuilder } from "discord.js";
import { createCanvas, type Canvas } from "canvas";

import type { BusiestHour, PopulationFeed } from "../../../infrastructure/http/dashboard/DashboardPopulationClient.js";
import { encodePng } from "../../../shared/discord/canvasEncoding.js";
import { canvasFont } from "../../../shared/discord/canvasFonts.js";

/**
 * The players-online chart and busiest times on `/server status` (#90). The dashboard samples the player count and
 * sends hourly buckets for the last seven days (`DashboardPopulationClient`); this module draws them as one bar per
 * hour and turns the busiest UTC hours into Discord timestamps, which every member's client shows in their own time
 * zone. Hours the dashboard did not sample are left blank on the chart, never drawn as zero players.
 */
export const POPULATION_CHART_NAME = "dune-players-online.png";

const HOUR_MS = 3_600_000;
const WINDOW_HOURS = 168;
const WIDTH = 1200;
const HEIGHT = 420;
const PLOT = { left: 72, top: 92, width: 1096, height: 260 } as const;
const COLORS = {
  background: "#111820",
  panel: "#1b2530",
  grid: "#34404c",
  axis: "#adbac7",
  title: "#8f9bff",
  subtitle: "#ccd6df",
  average: "#5b6cff",
  peak: "#9b6bff",
  muted: "#a0adba",
} as const;
const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"] as const;

/** Start of the UTC hour containing `time`. */
const hourStart = (time: number): number => Math.floor(time / HOUR_MS) * HOUR_MS;

/** A round axis ceiling (1, 2, 5, 10, 20, 50 …) at or above the busiest hour, so tick labels stay whole numbers. */
export function chartCeiling(peak: number): number {
  if (!(peak > 0)) return 4;
  const magnitude = 10 ** Math.floor(Math.log10(peak));
  for (const step of [1, 2, 4, 5, 10]) {
    if (step * magnitude >= peak) return Math.max(4, step * magnitude);
  }
  return Math.max(4, 10 * magnitude);
}

/** Draws the chart synchronously; split from encoding so tests can inspect the canvas without a thread pool. */
export function drawPopulationChart(feed: PopulationFeed, now: number): Canvas {
  const canvas = createCanvas(WIDTH, HEIGHT);
  const ctx = canvas.getContext("2d");
  ctx.fillStyle = COLORS.background;
  ctx.fillRect(0, 0, WIDTH, HEIGHT);
  ctx.fillStyle = COLORS.title;
  ctx.font = canvasFont("bold 26px");
  ctx.fillText("PLAYERS ONLINE  /  LAST 7 DAYS", 32, 44);
  ctx.fillStyle = COLORS.subtitle;
  ctx.font = canvasFont("16px");
  ctx.fillText("Hourly average (bars) and peak (marks)  |  New York time", 32, 72);

  const end = hourStart(now) + HOUR_MS;
  const start = end - WINDOW_HOURS * HOUR_MS;
  const hours = feed.hours.filter((entry) => entry.at >= start && entry.at < end);
  const ceiling = chartCeiling(hours.reduce((max, entry) => Math.max(max, entry.peak), 0));
  const slot = PLOT.width / WINDOW_HOURS;
  const y = (value: number): number => PLOT.top + PLOT.height * (1 - Math.min(value, ceiling) / ceiling);

  ctx.font = canvasFont("13px");
  for (let tick = 0; tick <= 4; tick += 1) {
    const value = (ceiling * (4 - tick)) / 4;
    const yy = y(value);
    ctx.strokeStyle = COLORS.grid;
    ctx.beginPath();
    ctx.moveTo(PLOT.left, yy);
    ctx.lineTo(PLOT.left + PLOT.width, yy);
    ctx.stroke();
    ctx.fillStyle = COLORS.axis;
    ctx.textAlign = "right";
    ctx.fillText(String(Math.round(value)), PLOT.left - 10, yy + 4);
  }

  // One label per New York midnight in the window, so the days line up with the bars below them.
  ctx.textAlign = "left";
  for (let day = hourStart(start); day < end; day += HOUR_MS) {
    const local = easternDayAndHour(day);
    if (local.hour !== 0) continue;
    const date = new Date(`${local.day}T12:00:00Z`);
    const xx = PLOT.left + ((day - start) / HOUR_MS) * slot;
    ctx.strokeStyle = COLORS.grid;
    ctx.beginPath();
    ctx.moveTo(xx, PLOT.top);
    ctx.lineTo(xx, PLOT.top + PLOT.height);
    ctx.stroke();
    ctx.fillStyle = COLORS.axis;
    ctx.fillText(`${WEEKDAYS[date.getUTCDay()]} ${date.getUTCDate()}`, xx + 4, PLOT.top + PLOT.height + 22);
  }

  if (!hours.length) {
    ctx.textAlign = "center";
    ctx.fillStyle = COLORS.muted;
    ctx.font = canvasFont("18px");
    ctx.fillText("No player count samples in the last seven days", PLOT.left + PLOT.width / 2, PLOT.top + PLOT.height / 2);
  }

  for (const entry of hours) {
    const xx = PLOT.left + ((entry.at - start) / HOUR_MS) * slot;
    const top = y(entry.average);
    ctx.fillStyle = COLORS.average;
    ctx.fillRect(xx + 0.5, top, Math.max(1, slot - 1), PLOT.top + PLOT.height - top);
    ctx.fillStyle = COLORS.peak;
    ctx.fillRect(xx + 0.5, y(entry.peak) - 1, Math.max(1, slot - 1), 2);
  }

  ctx.textAlign = "left";
  ctx.fillStyle = COLORS.muted;
  ctx.font = canvasFont("13px");
  ctx.fillText(`${feed.samples} samples  •  Blank hours were not sampled, not empty`, 32, HEIGHT - 16);
  return canvas;
}

export async function renderPopulationChart(feed: PopulationFeed, now: number): Promise<AttachmentBuilder> {
  return new AttachmentBuilder(await encodePng(drawPopulationChart(feed, now)), { name: POPULATION_CHART_NAME })
    .setDescription(populationChartDescription(feed));
}

/**
 * The next time (epoch seconds) the UTC hour `hour` starts, at or after `now`. Discord's `<t:…:t>` shows only the time
 * of day, in the reader's zone; using the next occurrence keeps daylight-saving changes right for the coming day.
 */
export function nextHourStart(hour: number, now: number): number {
  const date = new Date(now);
  let at = Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate(), hour);
  if (at < hourStart(now)) at += 24 * HOUR_MS;
  return Math.floor(at / 1000);
}

const players = (value: number): string => `${Number.isInteger(value) ? value : value.toFixed(1)} ${value === 1 ? "player" : "players"}`;

/** Lines for the "Busiest times" section, busiest first. Empty when the dashboard named none. */
export function busiestTimeLines(busiest: readonly BusiestHour[], now: number): string[] {
  return busiest.map((entry, index) => `**${index + 1}.** <t:${nextHourStart(entry.hour, now)}:t> — about ${players(entry.average)} online`);
}

/** The week's figures shown above the chart. */
/**
 * Alt text for the players-online chart (#84) with the figures the chart shows: the week's peak hour, the average
 * while sampled, the latest count and how many samples it rests on. Times are written out in New York time, as on the chart.
 */
export function populationChartDescription(feed: PopulationFeed): string {
  const head = "Bar chart of players online per hour over the last seven days, New York time.";
  if (!feed.hours.length) return `${head} No player count samples in this window.`;
  const peak = feed.hours.reduce((best, entry) => (entry.peak > best.peak ? entry : best));
  const sampled = feed.hours.reduce((sum, entry) => sum + entry.average * entry.samples, 0);
  const total = feed.hours.reduce((sum, entry) => sum + entry.samples, 0);
  const when = (ms: number) => easternStamp(ms);
  const parts = [
    head,
    `Peak ${players(peak.peak)} in the hour from ${when(peak.at)}.`,
    `Average ${players(Math.round((sampled / total) * 10) / 10)} while sampled.`,
  ];
  if (feed.latest) parts.push(`Latest count ${players(feed.latest.online)} at ${when(feed.latest.at)}.`);
  parts.push(`${feed.samples} samples; hours without samples are left blank.`);
  return parts.join(" ");
}

export function populationSummaryLines(feed: PopulationFeed): string[] {
  if (!feed.hours.length) return ["No player count samples in the last seven days."];
  const peak = feed.hours.reduce((best, entry) => (entry.peak > best.peak ? entry : best));
  const sampled = feed.hours.reduce((sum, entry) => sum + entry.average * entry.samples, 0);
  const total = feed.hours.reduce((sum, entry) => sum + entry.samples, 0);
  return [
    `**Peak this week:** ${players(peak.peak)} (<t:${Math.floor(peak.at / 1000)}:f>)`,
    `**Average while sampled:** ${players(Math.round((sampled / total) * 10) / 10)}`,
  ];
}
