import type { Client, SendableChannels } from "discord.js";
import { createLogger } from "../../../client/logger.js";
import { isPrimaryShard } from "../../../shared/process/shardIdentity.js";
import { truncateDiscordText } from "../../../shared/discord/discordLimits.js";
import { nextReboot } from "../../world/reboots/rebootSchedule.js";
import { findHealthIssues, readHealthAlertConfig, scopeOfKey, type HealthAlertConfig, type HealthIssue, type HealthSample } from "./healthChecks.js";

const logger = createLogger("SERVER HEALTH");
const MINUTE = 60_000;
const CHECK_EVERY_MS = MINUTE;
/** Backups change a few times a day, so the list is read less often than the live checks. */
const BACKUP_EVERY_MS = 15 * MINUTE;
const HISTORY_LIMIT = 50;
const OPEN_MARKER = "-# health-open: ";
const CLEAR_MARKER = "-# health-clear: ";
const MESSAGE_LIMIT = 1_900;

/** Every check that is still running gets the same short cache, so /server status in the same minute shares it. */
const READ_OPTIONS = { cacheTtlMs: 10_000 } as const;

interface TrackedIssue { issue: HealthIssue; since: number }

/**
 * Tracks issues between checks. An issue only pings staff once it has lasted its `sustainMs`, is pinged once while it
 * lasts, and gets one "recovered" line when it clears. An issue whose Console read failed this round is left alone, so
 * a flaky read never announces a recovery.
 */
class HealthTracker {
  private readonly pending = new Map<string, TrackedIssue>();
  private readonly firing = new Map<string, HealthIssue>();

  public get openKeys(): string[] {
    return [...this.firing.keys()];
  }

  /** Marks issues as already announced, such as the open alerts found in the channel after a restart. */
  public restore(keys: Iterable<string>): void {
    for (const key of keys) {
      if (this.firing.has(key)) continue;
      this.firing.set(key, { key, scope: scopeOfKey(key), emoji: "", title: key, detail: "", sustainMs: 0, recovered: `\`${key}\` is healthy again.` });
    }
  }

  /** Forgets issues that have not been announced yet (the reboot window); announced ones stay open. */
  public resetPending(): void {
    this.pending.clear();
  }

  public step(sample: HealthSample, config: HealthAlertConfig, now: number): { fired: HealthIssue[]; cleared: HealthIssue[] } {
    const { issues, checked } = findHealthIssues(sample, config, now);
    const seen = new Set(issues.map((issue) => issue.key));
    const fired: HealthIssue[] = [];
    for (const issue of issues) {
      const open = this.firing.get(issue.key);
      if (open) {
        // Keep a restored placeholder's wording fresh for the recovery line.
        if (!open.emoji) this.firing.set(issue.key, issue);
        continue;
      }
      const tracked = this.pending.get(issue.key) ?? { issue, since: now };
      tracked.issue = issue;
      this.pending.set(issue.key, tracked);
      if (now - tracked.since >= issue.sustainMs) {
        this.pending.delete(issue.key);
        this.firing.set(issue.key, issue);
        fired.push(issue);
      }
    }
    const cleared: HealthIssue[] = [];
    for (const [key, tracked] of this.pending) {
      if (!seen.has(key) && checked.has(tracked.issue.scope)) this.pending.delete(key);
    }
    for (const [key, issue] of this.firing) {
      if (!seen.has(key) && checked.has(issue.scope)) {
        this.firing.delete(key);
        cleared.push(issue);
      }
    }
    return { fired, cleared };
  }
}

function footer(marker: string, keys: string[]): string {
  return `${marker}${keys.join(" ")}`;
}

function buildHealthAlert(issues: HealthIssue[], roleId: string | null): string {
  const lines = issues.map((issue) => `- ${issue.emoji} **${issue.title}:** ${issue.detail}`);
  const head = `🚨 ${roleId ? `<@&${roleId}> ` : ""}**Server health alert**`;
  const tail = footer(OPEN_MARKER, issues.map((issue) => issue.key));
  return `${head}\n${truncateDiscordText(lines.join("\n"), MESSAGE_LIMIT - head.length - tail.length - 2, "…")}\n${tail}`;
}

function buildHealthRecovery(issues: HealthIssue[]): string {
  const lines = issues.map((issue) => `- ${issue.recovered}`);
  const head = "✅ **Server health recovered**";
  const tail = footer(CLEAR_MARKER, issues.map((issue) => issue.key));
  return `${head}\n${truncateDiscordText(lines.join("\n"), MESSAGE_LIMIT - head.length - tail.length - 2, "…")}\n${tail}`;
}

/** Open issue keys from the bot's own alert history, oldest message first, so a restart neither re-pings nor forgets. */
function openKeysFromHistory(contents: string[]): Set<string> {
  const open = new Set<string>();
  for (const content of contents) {
    for (const line of content.split("\n")) {
      const marker = line.startsWith(OPEN_MARKER) ? OPEN_MARKER : line.startsWith(CLEAR_MARKER) ? CLEAR_MARKER : null;
      if (!marker) continue;
      for (const key of line.slice(marker.length).split(/\s+/).filter(Boolean)) {
        if (marker === OPEN_MARKER) open.add(key);
        else open.delete(key);
      }
    }
  }
  return open;
}

/** True from each daily reboot until `rebootQuietMinutes` after it (end excluded), when services are expected to be down. */
function inRebootWindow(now: number, config: HealthAlertConfig): boolean {
  if (config.rebootQuietMinutes <= 0) return false;
  return nextReboot(now - config.rebootQuietMinutes * MINUTE, config.schedule) <= now;
}

interface HealthReader {
  status(): Promise<unknown>;
  services(): Promise<unknown>;
  performance(): Promise<unknown>;
  backups(): Promise<unknown>;
}

/** Each read fails on its own; a failure becomes `undefined` so only that part of the check is skipped. */
async function readSample(reader: HealthReader, withBackups: boolean): Promise<HealthSample> {
  const settle = async (read: () => Promise<unknown>): Promise<unknown> => {
    try {
      return await read();
    } catch {
      return undefined;
    }
  };
  const [status, services, performance, backups] = await Promise.all([
    settle(() => reader.status()),
    settle(() => reader.services()),
    settle(() => reader.performance()),
    withBackups ? settle(() => reader.backups()) : Promise.resolve(undefined),
  ]);
  return { status, services, performance, backups };
}

async function loadHistory(client: Client, channel: SendableChannels): Promise<string[]> {
  if (!("messages" in channel)) return [];
  const history = await channel.messages.fetch({ limit: HISTORY_LIMIT });
  return [...history.values()]
    .filter((message) => message.author.id === client.user?.id)
    .sort((a, b) => a.createdTimestamp - b.createdTimestamp)
    .map((message) => message.content);
}

function createHealthMonitor(client: Client, config: HealthAlertConfig, reader: HealthReader): (now?: number) => Promise<void> {
  const tracker = new HealthTracker();
  let restored = false;
  let busy = false;
  let backupsReadAt = Number.NEGATIVE_INFINITY;
  return async (now = Date.now()): Promise<void> => {
    if (busy || !client.user || !isPrimaryShard()) return;
    busy = true;
    try {
      const channel = await client.channels.fetch(config.channelId);
      if (!channel?.isSendable()) throw new Error(`Health alert channel ${config.channelId} is not sendable.`);
      if (!restored) {
        tracker.restore(openKeysFromHistory(await loadHistory(client, channel)));
        restored = true;
      }
      if (inRebootWindow(now, config)) {
        // Dev note: Even sandworms get a quiet hour; the 4 AM reboot is not an outage.
        tracker.resetPending();
        return;
      }
      const withBackups = config.backupHours > 0 && now - backupsReadAt >= BACKUP_EVERY_MS;
      const sample = await readSample(reader, withBackups);
      if (sample.backups !== undefined) backupsReadAt = now;
      const { fired, cleared } = tracker.step(sample, config, now);
      if (fired.length) {
        await channel.send({ content: buildHealthAlert(fired, config.roleId), allowedMentions: { parse: [], roles: config.roleId ? [config.roleId] : [] } });
        logger.warn(`Server health alert: ${fired.map((issue) => issue.key).join(", ")}.`);
      }
      if (cleared.length) {
        await channel.send({ content: buildHealthRecovery(cleared), allowedMentions: { parse: [] } });
        logger.info(`Server health recovered: ${cleared.map((issue) => issue.key).join(", ")}.`);
      }
    } finally {
      busy = false;
    }
  };
}

function safeHealthAlertConfig(env: NodeJS.ProcessEnv = process.env): HealthAlertConfig | null {
  try {
    return readHealthAlertConfig(env);
  } catch (error: unknown) {
    logger.warn(`Server health alerts are off: ${error instanceof Error ? error.message : String(error)}`);
    return null;
  }
}

/** Checks the Console every minute on shard 0; off unless `HEALTH_ALERT_CHANNEL_ID` is set. */
function startHealthAlerts(client: Client): NodeJS.Timeout | undefined {
  const config = safeHealthAlertConfig();
  if (!config || !isPrimaryShard()) return;
  const api = client.duneApi as Client["duneApi"] | undefined;
  if (!api) {
    logger.warn("Server health alerts are off: the Dune Console is not configured.");
    return;
  }
  const reader: HealthReader = {
    status: () => api.call("GET", "/api/server/status", READ_OPTIONS),
    services: () => api.call("GET", "/api/server/services", READ_OPTIONS),
    performance: () => api.call("GET", "/api/server/performance", READ_OPTIONS),
    backups: () => api.call("GET", "/api/backups", READ_OPTIONS),
  };
  const check = createHealthMonitor(client, config, reader);
  const tick = (): void => { void check().catch((error: unknown) => logger.error("Unable to run the server health check; will retry.", error)); };
  tick();
  return setInterval(tick, CHECK_EVERY_MS);
}

export { buildHealthAlert, buildHealthRecovery, createHealthMonitor, HealthTracker, inRebootWindow, openKeysFromHistory, safeHealthAlertConfig, startHealthAlerts };
export type { HealthReader };
