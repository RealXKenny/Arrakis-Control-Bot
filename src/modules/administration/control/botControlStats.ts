import { container } from "@sapphire/framework";
import { version as discordJsVersion, type Client } from "discord.js";

import { BotStatsRepository, type BotStatsSection, type BotStatsSections } from "../../../infrastructure/database/stats/BotStatsRepository.js";
import { getBotVersion } from "../../../infrastructure/config/version.js";
import { withDeadline } from "../../../shared/async/withDeadline.js";
import { backupEntries, findHealthIssues, newestBackupAt, readHealthThresholds, type HealthIssue, type HealthSample } from "../../server/health/healthChecks.js";
import type { RuntimeSnapshot } from "../../system/RuntimeMonitor.js";

/**
 * Numbers for the bot control panel: what the bot process, the Discord gateway, the community and the game server look
 * like right now. Reads go through the same Console cache as `/server status`, and each read fails on its own, so one
 * slow service never blanks the whole panel.
 */

// A panel refresh and a button press a few seconds apart share one Console round trip.
const CONSOLE_READ = { cacheTtlMs: 10_000 } as const;
/** How often shard 0 re-reads the stats on the panel. */
const BOT_CONTROL_REFRESH_MINUTES = 5;
const PANEL_READ_DEADLINE_MS = 8_000;

interface DiscordStats {
  ready: boolean;
  pingMs: number | null;
  uptimeMs: number;
  guilds: number;
  members: number;
  shards: number;
}

interface GameServerStats {
  overall: string;
  population: string | null;
  cpuPercent: number | null;
  memoryPercent: number | null;
  diskPercent: number | null;
  /** Open health issues, or null when the `HEALTH_ALERT_*` limits are invalid. */
  issues: HealthIssue[] | null;
}

interface ControlPanelStats {
  version: string;
  discord: DiscordStats;
  runtime: RuntimeSnapshot | null;
  /** Null when the Console is not set up; `{ error }` when it did not answer. */
  server: GameServerStats | { error: string } | null;
  at: number;
}

type ConsoleApi = Pick<Client["duneApi"], "call">;

function consoleOf(client: Client): ConsoleApi | null {
  return (client.duneApi as Client["duneApi"] | undefined) ?? null;
}

const isRecord = (value: unknown): value is Record<string, unknown> => !!value && typeof value === "object" && !Array.isArray(value);
const finite = (value: unknown): number | null => (typeof value === "number" && Number.isFinite(value) ? value : null);
const stdoutOf = (value: unknown): string => (isRecord(value) && typeof value.stdout === "string" ? value.stdout : typeof value === "string" ? value : "");

async function settle<T>(read: () => Promise<T>): Promise<T | undefined> {
  try {
    return await read();
  } catch {
    return undefined;
  }
}

function discordStats(client: Client): DiscordStats {
  const members = client.guilds.cache.reduce((total, guild) => total + (guild.memberCount ?? 0), 0);
  return {
    ready: client.isReady(),
    pingMs: client.ws.ping >= 0 ? Math.round(client.ws.ping) : null,
    uptimeMs: client.uptime ?? 0,
    guilds: client.guilds.cache.size,
    members,
    shards: client.shard?.count ?? 1,
  };
}

/** Reads status, services and performance once; the health issues use the same limits as the staff health alerts. */
async function readServerSample(api: ConsoleApi, withBackups = false, deadlineMs?: number): Promise<HealthSample> {
  const read = (route: string) => settle(() => {
    const call = api.call("GET", route, CONSOLE_READ);
    return deadlineMs === undefined ? call : withDeadline(call, deadlineMs);
  });
  const [status, services, performance, backups] = await Promise.all([
    read("/api/server/status"),
    read("/api/server/services"),
    read("/api/server/performance"),
    withBackups ? read("/api/backups") : Promise.resolve(undefined),
  ]);
  return { status, services, performance, backups };
}

function healthIssuesOf(sample: HealthSample, now: number): HealthIssue[] | null {
  try {
    return findHealthIssues(sample, readHealthThresholds(), now).issues;
  } catch {
    return null;
  }
}

function serverStatsFrom(sample: HealthSample, now: number): GameServerStats | { error: string } {
  if (sample.status === undefined && sample.services === undefined && sample.performance === undefined) {
    return { error: "The Dune Console did not answer." };
  }
  const stdout = stdoutOf(sample.status);
  const performance = isRecord(sample.performance) ? sample.performance : {};
  return {
    overall: /Overall:\s+(\S+)/.exec(stdout)?.[1]?.toUpperCase() ?? "UNKNOWN",
    population: /Population:\s+(.+)/.exec(stdout)?.[1]?.trim() || null,
    cpuPercent: finite(performance.cpuPercent),
    memoryPercent: isRecord(performance.memory) ? finite(performance.memory.percent) : null,
    diskPercent: isRecord(performance.disk) ? finite(performance.disk.percent) : null,
    issues: healthIssuesOf(sample, now),
  };
}

async function collectControlPanelStats(client: Client, now = Date.now(), withServer = true): Promise<ControlPanelStats> {
  const api = withServer ? consoleOf(client) : null;
  const [runtime, sample] = await Promise.all([
    client.runtimeMonitor ? settle(() => client.runtimeMonitor!.snapshot(new Date(now))) : Promise.resolve(undefined),
    // A slow Console must not hold up the panel at start-up; its line then says it did not answer.
    api ? readServerSample(api, false, PANEL_READ_DEADLINE_MS) : Promise.resolve(null),
  ]);
  return {
    version: getBotVersion(),
    discord: discordStats(client),
    runtime: runtime ?? null,
    server: sample ? serverStatsFrom(sample, now) : null,
    at: now,
  };
}

function formatUptime(milliseconds: number): string {
  const totalMinutes = Math.floor(Math.max(0, milliseconds) / 60_000);
  const days = Math.floor(totalMinutes / 1_440);
  const hours = Math.floor((totalMinutes % 1_440) / 60);
  const minutes = totalMinutes % 60;
  return [days ? `${days}d` : null, hours ? `${hours}h` : null, `${minutes}m`].filter(Boolean).join(" ");
}

const count = (value: number): string => value.toLocaleString("en-US");
const percent = (value: number | null): string => (value === null ? "n/a" : `${Math.round(value)}%`);
const plural = (value: number, word: string): string => `${count(value)} ${word}${value === 1 ? "" : "s"}`;

function overallEmoji(overall: string): string {
  if (overall === "READY") return "🟢";
  if (overall === "UNKNOWN") return "⚪";
  return "🔴";
}

function healthLine(issues: HealthIssue[] | null): string {
  if (issues === null) return "**Health** ⚠️ the `HEALTH_ALERT_*` limits are invalid";
  if (!issues.length) return "**Health** ✅ no issues";
  return `**Health** ⚠️ ${issues.slice(0, 3).map((issue) => issue.title).join(", ")}${issues.length > 3 ? ` (+${issues.length - 3})` : ""}`;
}

/** The live stats block on the panel itself; kept short so it reads at a glance. */
function formatPanelStats(stats: ControlPanelStats): string {
  const { discord, runtime, server } = stats;
  const lines = [
    "### Live stats",
    `**Bot** v${stats.version} · ${discord.ready ? "online" : "reconnecting"} · up ${formatUptime(discord.uptimeMs)} · ping ${discord.pingMs ?? "n/a"} ms · ${plural(discord.shards, "shard")}`,
    `**Community** ${plural(discord.members, "member")} in ${plural(discord.guilds, "server")}`,
  ];
  if (runtime) {
    const database = runtime.database.configured ? (runtime.database.healthy ? "✅ database" : "⚠️ database down") : "➖ no database";
    lines.push(`**Process** ${runtime.memory.rssMb} MB memory · event loop p99 ${runtime.eventLoop.p99Ms} ms · ${database}${runtime.openCircuits.length ? ` · ⚠️ ${plural(runtime.openCircuits.length, "open circuit")}` : ""}`);
  }
  if (server && "error" in server) {
    lines.push(`**Game server** ⚠️ ${server.error}`);
  } else if (server) {
    lines.push(`**Game server** ${overallEmoji(server.overall)} **${server.overall}**${server.population ? ` · ${server.population}` : ""} · CPU ${percent(server.cpuPercent)} · RAM ${percent(server.memoryPercent)} · Disk ${percent(server.diskPercent)}`);
    lines.push(healthLine(server.issues));
  }
  lines.push(`-# Updated <t:${Math.floor(stats.at / 1000)}:R> · refreshes every ${BOT_CONTROL_REFRESH_MINUTES} minutes or with **Refresh Stats**`);
  return lines.join("\n");
}

/** Bot Diagnostics: the process and gateway in full. */
function formatDiagnostics(client: Client, stats: ControlPanelStats): string {
  const { discord, runtime } = stats;
  const memory = process.memoryUsage();
  const mb = (bytes: number): string => `${Math.round(bytes / 1_048_576)} MB`;
  const commands = safeStoreSize("commands");
  const handlers = safeStoreSize("interaction-handlers");
  const lines = [
    "**Bot diagnostics**",
    `Version: **${stats.version}** · Node.js ${process.version} · discord.js ${discordJsVersion}`,
    `Gateway: ${discord.ready ? "✅ ready" : "⚠️ reconnecting"} · ${discord.pingMs ?? "n/a"} ms · ${plural(discord.shards, "shard")}${client.shard ? ` (this is shard ${client.shard.ids.join(", ")})` : ""}`,
    `Uptime: bot ${formatUptime(discord.uptimeMs)} · process ${formatUptime(process.uptime() * 1000)}`,
    `Servers: ${count(discord.guilds)} · Members: ${count(discord.members)} · Cached channels: ${count(client.channels.cache.size)}`,
    `Loaded: ${commands === null ? "n/a" : count(commands)} command pieces · ${handlers === null ? "n/a" : count(handlers)} component handlers`,
    `Memory: RSS ${mb(memory.rss)} · heap ${mb(memory.heapUsed)} / ${mb(memory.heapTotal)} · external ${mb(memory.external)}`,
  ];
  if (runtime) {
    lines.push(`Event loop: p50 ${runtime.eventLoop.p50Ms} ms · p99 ${runtime.eventLoop.p99Ms} ms · max ${runtime.eventLoop.maxMs} ms`);
    const pools = runtime.database.pools;
    const database = runtime.database.configured ? (runtime.database.healthy ? "✅ answering" : "⚠️ not answering") : "➖ not configured";
    lines.push(`Database: ${database}${pools ? ` · interactive ${pools.interactive.total - pools.interactive.idle}/${pools.interactive.total} busy, ${pools.interactive.waiting} waiting · background ${pools.background.total - pools.background.idle}/${pools.background.total} busy` : ""}`);
    if (runtime.cachedMessages !== null) lines.push(`Cached messages: ${count(runtime.cachedMessages)}${runtime.archiveBuffered !== null ? ` · archive buffer ${count(runtime.archiveBuffered)}` : ""}`);
    lines.push(`Discord rate limits since start: ${count(runtime.restRateLimits)}`);
    lines.push(runtime.openCircuits.length ? `⚠️ Open circuits: ${runtime.openCircuits.map((name) => `\`${name}\``).join(", ")}` : "Upstream circuits: ✅ all closed");
  }
  return lines.join("\n");
}

function safeStoreSize(name: "commands" | "interaction-handlers"): number | null {
  try {
    return container.stores.get(name).size;
  } catch {
    return null;
  }
}

/** The same sections the dashboard's staff pages get, limited to the features that are switched on. */
function enabledBotStatsSections(client: Client): Set<BotStatsSection> {
  const on = new Set<BotStatsSection>(["tickets"]);
  if (client.suggestions) on.add("suggestions");
  if (client.giveaways) on.add("giveaways");
  if (client.honeypot) on.add("honeypot");
  if (client.staffApplications) on.add("applications");
  if (client.reminders) on.add("reminders");
  if (client.leveling) on.add("levels");
  if (client.messageArchive) on.add("messages");
  if (client.voiceRooms) on.add("voiceRooms");
  if (client.commandUsage) on.add("commandUsage");
  return on;
}

async function readCommunityStats(client: Client): Promise<string> {
  if (!client.tickets) return "Community stats need `DATABASE_URL`.";
  const sections = await new BotStatsRepository(client.tickets.backgroundPool).read(enabledBotStatsSections(client), () => undefined);
  return formatCommunityStats(sections, discordStats(client));
}

function formatCommunityStats(sections: BotStatsSections, discord: Pick<DiscordStats, "members" | "guilds">): string {
  const lines = ["**Community stats**", `Members: ${count(discord.members)} in ${plural(discord.guilds, "server")}`];
  const { tickets, suggestions, giveaways, honeypot, applications, reminders, levels, messages, voiceRooms } = sections;
  if (tickets) {
    const median = tickets.medianCloseHours7d === null ? "" : ` · median close ${tickets.medianCloseHours7d.toFixed(1)} h`;
    lines.push(`Tickets: ${count(tickets.open)} open (${count(tickets.unclaimed)} unclaimed) · ${count(tickets.opened24h)} opened today · ${count(tickets.opened7d)} opened / ${count(tickets.closed7d)} closed this week${median}`);
  }
  if (applications) lines.push(`Staff applications: ${count(applications.pending)} pending · ${count(applications.decided30d)} decided in 30 days`);
  if (suggestions) lines.push(`Suggestions: ${count(suggestions.posts)} total · ${count(suggestions.new7d)} new this week · ${count(suggestions.inProgress)} in progress · ${count(suggestions.implemented)} implemented`);
  if (giveaways) lines.push(`Giveaways: ${count(giveaways.active)} running (${count(giveaways.activeEntries)} ${giveaways.activeEntries === 1 ? "entry" : "entries"}) · ${count(giveaways.ended30d)} ended in 30 days`);
  if (levels) lines.push(`Leveling: ${count(levels.members)} ranked members · ${count(levels.active7d)} active this week`);
  if (messages) lines.push(`Messages: ${count(messages.archived24h)} archived · ${count(messages.deleted24h)} deleted in 24 h`);
  if (voiceRooms) lines.push(`Voice rooms: ${count(voiceRooms.active)} open`);
  if (reminders) lines.push(`Reminders: ${count(reminders.pending)} pending`);
  if (honeypot) lines.push(`Honeypot: ${count(honeypot.caught24h)} caught today · ${count(honeypot.caught7d)} this week · ${count(honeypot.caught30d)} in 30 days`);
  if (lines.length === 2) lines.push("No community features with stored data are switched on.");
  return lines.join("\n");
}

/** Game Server: state, population, load and health in one private reply. */
async function readServerSummary(client: Client, now = Date.now()): Promise<string> {
  const api = consoleOf(client);
  if (!api) return "The Dune Console is not configured.";
  const sample = await readServerSample(api, true);
  const stats = serverStatsFrom(sample, now);
  if ("error" in stats) return `⚠️ ${stats.error} Check that the Console is running and \`CONSOLE_URL\` is right.`;
  const stdout = stdoutOf(sample.status);
  const region = /Region:\s+(.+)/.exec(stdout)?.[1]?.trim();
  const notReady = [...stdout.matchAll(/^\s*(\S+)\s+(NOT_READY|STOPPED|UNKNOWN)\b/gm)].map((match) => `\`${match[1]}\` ${match[2]}`);
  const performance = isRecord(sample.performance) ? sample.performance : {};
  const uptime = typeof performance.uptime === "string" && performance.uptime.trim() ? performance.uptime.trim() : null;
  const newest = sample.backups === undefined ? null : newestBackupAt(sample.backups);
  const lines = [
    "**Game server**",
    `State: ${overallEmoji(stats.overall)} **${stats.overall}**${region ? ` · ${region}` : ""}${stats.population ? ` · population ${stats.population}` : ""}`,
    `Load: CPU ${percent(stats.cpuPercent)} · RAM ${percent(stats.memoryPercent)} · Disk ${percent(stats.diskPercent)}${uptime ? ` · host up ${uptime}` : ""}`,
    notReady.length ? `Not ready: ${notReady.slice(0, 8).join(", ")}${notReady.length > 8 ? ", …" : ""}` : null,
    newest === null ? null : `Newest backup: <t:${Math.floor(newest / 1000)}:R>`,
    "",
    formatHealthIssues(stats.issues),
    "-# Full details: `/server status`.",
  ];
  return lines.filter((line): line is string => line !== null).join("\n");
}

/** Health Check: the staff alert checks, run once now without waiting for the alert delays. */
async function readHealthCheck(client: Client, now = Date.now()): Promise<string> {
  const api = consoleOf(client);
  if (!api) return "The Dune Console is not configured.";
  const sample = await readServerSample(api, true);
  let issues: HealthIssue[];
  try {
    issues = findHealthIssues(sample, readHealthThresholds(), now).issues;
  } catch (error: unknown) {
    return `The health limits could not be read: ${error instanceof Error ? error.message : String(error)}`;
  }
  return `${formatHealthIssues(issues)}\n-# Same checks as the staff health alerts, shown now without their waiting periods.`;
}

function formatHealthIssues(issues: HealthIssue[] | null): string {
  if (issues === null) return "**Health check:** the `HEALTH_ALERT_*` limits are invalid.";
  if (!issues.length) return "**Health check:** ✅ No issues found.";
  return [`**Health check:** ⚠️ ${plural(issues.length, "issue")}`, ...issues.slice(0, 10).map((issue) => `${issue.emoji} **${issue.title}**: ${issue.detail}`)].join("\n");
}

/** Backups: how many there are and when the newest was made. */
async function readBackupSummary(client: Client): Promise<string> {
  const api = consoleOf(client);
  if (!api) return "The Dune Console is not configured.";
  const response = await api.call("GET", "/api/backups", CONSOLE_READ);
  const entries = backupEntries(response);
  const newest = newestBackupAt(response);
  if (entries === null) return "The Console answered, but its backup list could not be read. Use `/backups` for the full list.";
  return [
    "**Backups**",
    `Stored: **${count(entries.length)}**`,
    newest === null ? "Newest: unknown" : `Newest: <t:${Math.floor(newest / 1000)}:F> (<t:${Math.floor(newest / 1000)}:R>)`,
    "-# Download, restore or delete with `/backups`.",
  ].join("\n");
}

export {
  BOT_CONTROL_REFRESH_MINUTES,
  collectControlPanelStats,
  enabledBotStatsSections,
  formatCommunityStats,
  formatDiagnostics,
  formatPanelStats,
  formatUptime,
  readBackupSummary,
  readCommunityStats,
  readHealthCheck,
  readServerSummary,
  serverStatsFrom,
};
export type { ControlPanelStats };
