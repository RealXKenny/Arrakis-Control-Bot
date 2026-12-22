import { readRebootSchedule, type RebootSchedule } from "../../world/reboots/rebootSchedule.js";

/**
 * Server health checks for the staff alerts: what the Console's status, services, performance and backup reads say
 * is wrong right now. Everything here is pure so the thresholds can be tested without a Console.
 */

/** Which Console read an issue comes from. A read that failed this round leaves that scope's issues as they were. */
type HealthScope = "console" | "status" | "services" | "performance" | "backups" | "bot";

interface HealthIssue {
  /** Stable id, such as `cpu` or `service:dune-game`; written into the alert so a restart knows what is open. */
  key: string;
  scope: HealthScope;
  emoji: string;
  title: string;
  detail: string;
  /** How long the issue must last before staff are pinged. */
  sustainMs: number;
  /** Shown when the issue clears. */
  recovered: string;
}

/** The limits a health check measures against; the alert loop and the bot control panel's Health Check share them. */
interface HealthThresholds {
  cpuPercent: number;
  memoryPercent: number;
  diskPercent: number;
  /** Ping when the newest backup is older than this; 0 turns the backup check off. */
  backupHours: number;
  /** How long the server, a service or the Console must be down before staff are pinged. */
  downMinutes: number;
  /** How long CPU or memory must stay high before staff are pinged. */
  loadMinutes: number;
  /** Lower-case service names that are never reported (one-shot or optional containers). */
  ignoredServices: Set<string>;
  /** Ping when 95% of the last hour's commands did not finish within this many milliseconds (#232); 0 or unset is off. */
  replyP95Ms?: number;
  /** Ping when the bot process uses more memory than this many MB (#232); 0 or unset is off. */
  botMemoryMb?: number;
}

interface HealthAlertConfig extends HealthThresholds {
  channelId: string;
  /** Role pinged with each alert, or null to post without a ping. */
  roleId: string | null;
  /** No checks from the daily reboot until this many minutes after it. */
  rebootQuietMinutes: number;
  schedule: RebootSchedule;
  /** Minutes an alert may stay open before the owner gets a DM (#66); 0 never escalates. */
  escalateMinutes: number;
  /** Who gets the escalation DM; empty means the Discord server's owner. */
  escalateUserIds: readonly string[];
}

/** Results of one round of Console reads; `undefined` means that read failed or was not due. */
interface HealthSample {
  status?: unknown;
  services?: unknown;
  performance?: unknown;
  backups?: unknown;
  /** The bot's own reading (#232): reply times of the last hour and its memory use. */
  bot?: BotSample;
}

interface BotSample { replyCount: number; replyP95Ms: number | null; rssMb: number }

/** Too few commands in the window say nothing about speed. */
const MIN_REPLY_SAMPLES = 20;

const MINUTE = 60_000;
const SNOWFLAKE = /^\d{17,20}$/;
const DEFAULTS = { cpuPercent: 90, memoryPercent: 90, diskPercent: 90, backupHours: 26, downMinutes: 4, loadMinutes: 10, rebootQuietMinutes: 20, escalateMinutes: 15, replyP95Ms: 5_000 } as const;
/** At most this many people get the escalation DM, so a typo can't turn it into a mass DM. */
const MAX_ESCALATE_USERS = 5;

function readNumber(env: NodeJS.ProcessEnv, name: string, fallback: number, min: number, max: number): number {
  const raw = env[name]?.trim();
  if (!raw) return fallback;
  const value = Number(raw);
  if (!/^\d+$/.test(raw) || value < min || value > max) throw new Error(`${name} must be a whole number from ${min} to ${max}.`);
  return value;
}

/**
 * Optional staff health alerts: `HEALTH_ALERT_CHANNEL_ID` turns them on. `HEALTH_ALERT_ROLE_ID` (role to ping),
 * `HEALTH_ALERT_CPU_PERCENT`, `HEALTH_ALERT_MEMORY_PERCENT`, `HEALTH_ALERT_DISK_PERCENT` (default 90),
 * `HEALTH_ALERT_BACKUP_HOURS` (default 26, 0 off), `HEALTH_ALERT_DOWN_MINUTES` (default 4),
 * `HEALTH_ALERT_LOAD_MINUTES` (default 10), `HEALTH_ALERT_IGNORE_SERVICES` and `HEALTH_ALERT_REBOOT_QUIET_MINUTES`
 * (default 20, 0 off) tune it; the reboot time comes from `REBOOT_SCHEDULE`.
 */
function readHealthAlertConfig(env: NodeJS.ProcessEnv = process.env): HealthAlertConfig | null {
  const channelId = env.HEALTH_ALERT_CHANNEL_ID?.trim();
  if (!channelId) return null;
  if (!SNOWFLAKE.test(channelId)) throw new Error("HEALTH_ALERT_CHANNEL_ID must be a valid Discord channel ID.");
  const roleId = env.HEALTH_ALERT_ROLE_ID?.trim() || null;
  if (roleId && !SNOWFLAKE.test(roleId)) throw new Error("HEALTH_ALERT_ROLE_ID must be a valid Discord role ID.");
  return {
    channelId,
    roleId,
    ...readHealthThresholds(env),
    rebootQuietMinutes: readNumber(env, "HEALTH_ALERT_REBOOT_QUIET_MINUTES", DEFAULTS.rebootQuietMinutes, 0, 120),
    schedule: readRebootSchedule(env),
    escalateMinutes: readNumber(env, "HEALTH_ALERT_ESCALATE_MINUTES", DEFAULTS.escalateMinutes, 0, 1_440),
    escalateUserIds: readEscalateUsers(env),
  };
}

/** `HEALTH_ALERT_ESCALATE_USER_IDS`: comma-separated user ids, at most five; empty means the server owner. */
function readEscalateUsers(env: NodeJS.ProcessEnv): string[] {
  const ids = [...new Set((env.HEALTH_ALERT_ESCALATE_USER_IDS ?? "").split(",").map((id) => id.trim()).filter(Boolean))];
  if (ids.some((id) => !SNOWFLAKE.test(id)) || ids.length > MAX_ESCALATE_USERS) {
    throw new Error(`HEALTH_ALERT_ESCALATE_USER_IDS must list up to ${MAX_ESCALATE_USERS} Discord user IDs, separated by commas.`);
  }
  return ids;
}

/** The `HEALTH_ALERT_*` limits, read whether or not the alert channel is set. */
function readHealthThresholds(env: NodeJS.ProcessEnv = process.env): HealthThresholds {
  const ignored = (env.HEALTH_ALERT_IGNORE_SERVICES ?? "").split(",").map((name) => name.trim().toLowerCase()).filter(Boolean);
  return {
    cpuPercent: readNumber(env, "HEALTH_ALERT_CPU_PERCENT", DEFAULTS.cpuPercent, 1, 100),
    memoryPercent: readNumber(env, "HEALTH_ALERT_MEMORY_PERCENT", DEFAULTS.memoryPercent, 1, 100),
    diskPercent: readNumber(env, "HEALTH_ALERT_DISK_PERCENT", DEFAULTS.diskPercent, 1, 100),
    backupHours: readNumber(env, "HEALTH_ALERT_BACKUP_HOURS", DEFAULTS.backupHours, 0, 720),
    downMinutes: readNumber(env, "HEALTH_ALERT_DOWN_MINUTES", DEFAULTS.downMinutes, 0, 120),
    loadMinutes: readNumber(env, "HEALTH_ALERT_LOAD_MINUTES", DEFAULTS.loadMinutes, 0, 240),
    ignoredServices: new Set(ignored),
    replyP95Ms: readNumber(env, "HEALTH_ALERT_REPLY_P95_MS", DEFAULTS.replyP95Ms, 0, 900_000),
    botMemoryMb: readNumber(env, "HEALTH_ALERT_BOT_MEMORY_MB", 0, 0, 1_048_576),
  };
}

const isRecord = (value: unknown): value is Record<string, unknown> => !!value && typeof value === "object" && !Array.isArray(value);
const stdoutOf = (value: unknown): string | null => (isRecord(value) && typeof value.stdout === "string" ? value.stdout : typeof value === "string" ? value : null);
const finite = (value: unknown): number | null => (typeof value === "number" && Number.isFinite(value) ? value : null);

/** Keeps service names safe to write into the alert footer and to read back after a restart. */
function keyPart(value: string): string {
  return value.replace(/[^A-Za-z0-9_.-]/g, "_").slice(0, 64);
}

function statusIssues(status: unknown, config: HealthThresholds): HealthIssue[] {
  const stdout = stdoutOf(status);
  const overall = stdout ? /Overall:\s+(\S+)/.exec(stdout)?.[1]?.toUpperCase() : undefined;
  // An answer the bot can't read is not evidence of an outage.
  if (!stdout || !overall || overall === "READY") return [];
  const maps = [...stdout.matchAll(/^\s*(\S+)\s+(NOT_READY|STOPPED|UNKNOWN)\b/gm)].map((match) => `${match[1]} ${match[2]}`);
  return [{
    key: "server",
    scope: "status",
    emoji: "🔴",
    title: "Server not ready",
    detail: `The Console reports \`${overall}\`${maps.length ? ` (${maps.slice(0, 6).map((map) => `\`${map}\``).join(", ")}${maps.length > 6 ? ", …" : ""})` : ""}.`,
    sustainMs: config.downMinutes * MINUTE,
    recovered: "The server reports **READY** again.",
  }];
}

const DOWN_SERVICE = /\b(exited|dead|restarting|unhealthy|paused)\b/i;

function serviceIssues(services: unknown, config: HealthThresholds): HealthIssue[] {
  const stdout = stdoutOf(services);
  if (!stdout) return [];
  const lines = stdout.split(/\r?\n/).map((line) => line.trimEnd()).filter(Boolean);
  const header = lines.findIndex((line) => line.startsWith("NAMES"));
  if (header === -1) return [];
  const issues: HealthIssue[] = [];
  for (const line of lines.slice(header + 1)) {
    const match = /^(\S+)\s{2,}(.+?)(?:\s{2,}.*)?$/.exec(line);
    if (!match?.[1] || !match[2]) continue;
    const name = match[1];
    const state = match[2].trim();
    if (!DOWN_SERVICE.test(state) || config.ignoredServices.has(name.toLowerCase())) continue;
    issues.push({
      key: `service:${keyPart(name)}`,
      scope: "services",
      emoji: "🔴",
      title: "Service down",
      detail: `\`${name}\` is \`${state.slice(0, 80)}\`.`,
      sustainMs: config.downMinutes * MINUTE,
      recovered: `\`${name}\` is running again.`,
    });
  }
  return issues;
}

function performanceIssues(performance: unknown, config: HealthThresholds): HealthIssue[] {
  if (!isRecord(performance)) return [];
  const issues: HealthIssue[] = [];
  const cpu = finite(performance.cpuPercent);
  const memory = isRecord(performance.memory) ? finite(performance.memory.percent) : null;
  const disk = isRecord(performance.disk) ? finite(performance.disk.percent) : null;
  if (cpu !== null && cpu >= config.cpuPercent) {
    issues.push({ key: "cpu", scope: "performance", emoji: "🔥", title: "High CPU", detail: `${cpu.toFixed(1)}% (limit ${config.cpuPercent}%) for ${config.loadMinutes}+ minutes.`, sustainMs: config.loadMinutes * MINUTE, recovered: `CPU is back under ${config.cpuPercent}%.` });
  }
  if (memory !== null && memory >= config.memoryPercent) {
    issues.push({ key: "memory", scope: "performance", emoji: "🧠", title: "High memory", detail: `${memory.toFixed(1)}% used (limit ${config.memoryPercent}%) for ${config.loadMinutes}+ minutes.`, sustainMs: config.loadMinutes * MINUTE, recovered: `Memory is back under ${config.memoryPercent}%.` });
  }
  if (disk !== null && disk >= config.diskPercent) {
    issues.push({ key: "disk", scope: "performance", emoji: "💽", title: "Disk almost full", detail: `${disk.toFixed(1)}% used (limit ${config.diskPercent}%). Old backups or logs may need clearing.`, sustainMs: 0, recovered: `Disk use is back under ${config.diskPercent}%.` });
  }
  return issues;
}

function timestampOf(value: unknown): number | null {
  if (typeof value === "number" && Number.isFinite(value)) return value < 1e12 ? value * 1000 : value;
  if (typeof value !== "string" || !value.trim()) return null;
  const text = value.trim();
  const parsed = Date.parse(/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}(:\d{2})?$/.test(text) ? `${text.replace(" ", "T")}Z` : text);
  return Number.isFinite(parsed) ? parsed : null;
}

/** The backup entries in any of the shapes `/api/backups` is known to answer with, or null when the shape is unknown. */
function backupEntries(response: unknown): unknown[] | null {
  let entries: unknown[] | null = Array.isArray(response) ? response : null;
  if (!entries && isRecord(response)) {
    entries = Array.isArray(response.backups) ? response.backups : Array.isArray(response.data) ? response.data : null;
    if (!entries && typeof response.stdout === "string") {
      entries = [...response.stdout.matchAll(/^\s*(\d{4}-\d{2}-\d{2})\s+(\d{2}:\d{2}:\d{2})\s+\S/gm)].map((match) => `${match[1]} ${match[2]}`);
    }
  }
  return entries;
}

/** The newest backup time in any of the shapes `/api/backups` is known to answer with, or null when none is readable. */
function newestBackupAt(response: unknown): number | null {
  let newest: number | null = null;
  for (const entry of backupEntries(response) ?? []) {
    const raw = isRecord(entry) ? (entry.timestamp ?? entry.createdAt ?? entry.created_at ?? entry.date ?? entry.modifiedAt ?? entry.mtime) : entry;
    const at = timestampOf(raw);
    if (at !== null && (newest === null || at > newest)) newest = at;
  }
  return newest;
}

function backupIssues(backups: unknown, config: HealthThresholds, now: number): HealthIssue[] {
  if (config.backupHours <= 0) return [];
  const newest = newestBackupAt(backups);
  // Unknown shapes or an empty answer are not reported: the Console's backup list format is not documented.
  if (newest === null || now - newest < config.backupHours * 60 * MINUTE) return [];
  return [{
    key: "backup",
    scope: "backups",
    emoji: "💾",
    title: "Backups overdue",
    detail: `The newest backup is from <t:${Math.floor(newest / 1000)}:R> (limit ${config.backupHours} hours). A scheduled backup may have failed; check \`/backups\`.`,
    sustainMs: 0,
    recovered: "A new backup was made.",
  }];
}

function botIssues(bot: BotSample, config: HealthThresholds): HealthIssue[] {
  const issues: HealthIssue[] = [];
  const sustainMs = config.loadMinutes * MINUTE;
  if (config.replyP95Ms && bot.replyP95Ms !== null && bot.replyCount >= MIN_REPLY_SAMPLES && bot.replyP95Ms > config.replyP95Ms) {
    issues.push({ key: "bot:replies", scope: "bot", emoji: "🐢", title: "Bot commands are slow", detail: `95% of the last hour's commands took up to ${(bot.replyP95Ms / 1_000).toFixed(1)} s (limit ${(config.replyP95Ms / 1_000).toFixed(1)} s).`, sustainMs, recovered: "Bot commands are quick again." });
  }
  if (config.botMemoryMb && bot.rssMb > config.botMemoryMb) {
    issues.push({ key: "bot:memory", scope: "bot", emoji: "🧠", title: "Bot memory high", detail: `The bot uses ${bot.rssMb} MB (limit ${config.botMemoryMb} MB).`, sustainMs, recovered: "Bot memory is back under its limit." });
  }
  return issues;
}

function consoleIssue(config: HealthThresholds): HealthIssue {
  return {
    key: "console",
    scope: "console",
    emoji: "📡",
    title: "Console not answering",
    detail: "The Dune Console API did not answer the status, services or performance checks.",
    sustainMs: config.downMinutes * MINUTE,
    recovered: "The Dune Console answers again.",
  };
}

/** What is wrong in one sample, and which scopes were actually checked (so an unread scope never "recovers"). */
function findHealthIssues(sample: HealthSample, config: HealthThresholds, now: number): { issues: HealthIssue[]; checked: Set<HealthScope> } {
  const checked = new Set<HealthScope>(["console"]);
  const issues: HealthIssue[] = [];
  if (sample.status === undefined && sample.services === undefined && sample.performance === undefined) issues.push(consoleIssue(config));
  if (sample.status !== undefined) { checked.add("status"); issues.push(...statusIssues(sample.status, config)); }
  if (sample.services !== undefined) { checked.add("services"); issues.push(...serviceIssues(sample.services, config)); }
  if (sample.performance !== undefined) { checked.add("performance"); issues.push(...performanceIssues(sample.performance, config)); }
  if (sample.backups !== undefined) { checked.add("backups"); issues.push(...backupIssues(sample.backups, config, now)); }
  if (sample.bot !== undefined) { checked.add("bot"); issues.push(...botIssues(sample.bot, config)); }
  return { issues, checked };
}

function scopeOfKey(key: string): HealthScope {
  if (key === "console") return "console";
  if (key === "server") return "status";
  if (key.startsWith("service:")) return "services";
  if (key === "backup") return "backups";
  if (key.startsWith("bot:")) return "bot";
  return "performance";
}

export { backupEntries, findHealthIssues, newestBackupAt, readHealthAlertConfig, readHealthThresholds, scopeOfKey };
export type { BotSample, HealthAlertConfig, HealthIssue, HealthSample, HealthScope, HealthThresholds };
