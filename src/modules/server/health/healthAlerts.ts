import type { Client, SendableChannels } from "discord.js";
import { sendMemberDm } from "../../../shared/discord/memberDm.js";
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
/** Written under the "still open" note (#66), so a restart doesn't DM the owner again about the same problem. */
const ESCALATED_MARKER = "-# health-escalated: ";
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

  /** The open issue with this key, or undefined once it cleared. */
  public open(key: string): HealthIssue | undefined {
    return this.firing.get(key);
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

/**
 * The recovery post. Each line links to the alert that announced the problem when the bot knows it (#66), so staff can
 * jump from the all-clear to what happened.
 */
function buildHealthRecovery(issues: HealthIssue[], alertUrls: ReadonlyMap<string, string> = new Map()): string {
  const lines = issues.map((issue) => {
    const url = alertUrls.get(issue.key);
    return `- ${issue.recovered}${url ? ` ([alert](${url}))` : ""}`;
  });
  const head = "✅ **Server health recovered**";
  const tail = footer(CLEAR_MARKER, issues.map((issue) => issue.key));
  return `${head}\n${truncateDiscordText(lines.join("\n"), MESSAGE_LIMIT - head.length - tail.length - 2, "…")}\n${tail}`;
}

/** An alert that is still open: where it was posted, when, and whether the owner was already sent a DM (#66). */
interface OpenAlert {
  url: string | null;
  at: number;
  escalated: boolean;
}

/** One of the bot's own messages in the alert channel, as the history needs it. */
interface HistoryMessage {
  content: string;
  url?: string;
  createdAt?: number;
}

/**
 * Open alerts from the bot's own alert history, oldest message first, so a restart neither re-pings, re-escalates nor
 * forgets: each open key with the alert that announced it and whether a "still open" note followed.
 */
function openAlertsFromHistory(messages: HistoryMessage[]): Map<string, OpenAlert> {
  const open = new Map<string, OpenAlert>();
  for (const message of messages) {
    for (const line of message.content.split("\n")) {
      const marker = [OPEN_MARKER, CLEAR_MARKER, ESCALATED_MARKER].find((candidate) => line.startsWith(candidate));
      if (!marker) continue;
      for (const key of line.slice(marker.length).split(/\s+/).filter(Boolean)) {
        if (marker === OPEN_MARKER) open.set(key, { url: message.url ?? null, at: message.createdAt ?? 0, escalated: false });
        else if (marker === CLEAR_MARKER) open.delete(key);
        else {
          const alert = open.get(key);
          if (alert) alert.escalated = true;
        }
      }
    }
  }
  return open;
}

/** Open issue keys from the bot's own alert history, oldest message first. */
function openKeysFromHistory(contents: string[]): Set<string> {
  return new Set(openAlertsFromHistory(contents.map((content) => ({ content }))).keys());
}

/** The channel note that an alert was escalated, with the marker a restart reads back. */
function buildEscalationNote(issues: HealthIssue[], minutes: number, reached: string[], failed: boolean): string {
  const who = reached.length > 0
    ? `Sent a DM to ${reached.map((id) => `<@${id}>`).join(", ")}.${failed ? " Some DMs could not be sent (closed DMs or not in the server)." : ""}`
    : "No DM could be sent (closed DMs or not in the server).";
  const lines = issues.map((issue) => `- ${[issue.emoji, issue.title].filter(Boolean).join(" ")}`);
  const head = `⏫ **Still open after ${minutes} minutes.** ${who}`;
  const tail = footer(ESCALATED_MARKER, issues.map((issue) => issue.key));
  return `${head}\n${truncateDiscordText(lines.join("\n"), MESSAGE_LIMIT - head.length - tail.length - 2, "…")}\n${tail}`;
}

/** The owner's DM about alerts still open after `minutes`. Fixed lines are catalog phrases, so the DM is translated. */
function buildEscalationDm(issues: HealthIssue[], minutes: number, alertUrls: ReadonlyMap<string, string>): string {
  const urls = [...new Set(issues.map((issue) => alertUrls.get(issue.key)).filter((url): url is string => Boolean(url)))];
  return truncateDiscordText([
    "## Server health alert still open",
    `These problems have lasted more than ${minutes} minutes:`,
    ...issues.map((issue) => `- ${issue.emoji} **${issue.title}:** ${issue.detail}`),
    ...urls.map((url) => `Open the alert: ${url}`),
  ].join("\n"), MESSAGE_LIMIT, "…");
}

/** The owner's DM once problems they were told about clear (#66). */
function buildRecoveryDm(issues: HealthIssue[], alertUrls: ReadonlyMap<string, string>): string {
  return truncateDiscordText(["## Server health recovered", ...buildHealthRecovery(issues, alertUrls).split("\n").slice(1, -1)].join("\n"), MESSAGE_LIMIT, "…");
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
  /** The bot's own reply times and memory (#232). */
  bot?(): HealthSample["bot"];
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
  const bot = reader.bot?.();
  return { status, services, performance, backups, ...(bot ? { bot } : {}) };
}

async function loadHistory(client: Client, channel: SendableChannels): Promise<HistoryMessage[]> {
  if (!("messages" in channel)) return [];
  const history = await channel.messages.fetch({ limit: HISTORY_LIMIT });
  return [...history.values()]
    .filter((message) => message.author.id === client.user?.id)
    .sort((a, b) => a.createdTimestamp - b.createdTimestamp)
    .map((message) => ({ content: message.content, url: message.url, createdAt: message.createdTimestamp }));
}

/** Who gets the escalation DM: `HEALTH_ALERT_ESCALATE_USER_IDS`, or else the owner of the channel's server. */
function escalationRecipients(channel: SendableChannels, config: HealthAlertConfig): string[] {
  if (config.escalateUserIds.length > 0) return [...config.escalateUserIds];
  const ownerId = "guild" in channel ? channel.guild?.ownerId : undefined;
  return ownerId ? [ownerId] : [];
}

/** DMs each recipient; returns who got it and whether any DM failed. A failed DM only logs. */
async function dmEach(client: Client, userIds: string[], content: string): Promise<{ reached: string[]; failed: boolean }> {
  const reached: string[] = [];
  let failed = false;
  for (const userId of userIds) {
    try {
      await sendMemberDm(client, await client.users.fetch(userId), { content, allowedMentions: { parse: [] } });
      reached.push(userId);
    } catch (error: unknown) {
      failed = true;
      logger.warn(`Unable to DM ${userId} about a server health alert; their DMs may be closed.`, error);
    }
  }
  return { reached, failed };
}

function createHealthMonitor(client: Client, config: HealthAlertConfig, reader: HealthReader): (now?: number) => Promise<void> {
  const tracker = new HealthTracker();
  /** Open alerts by issue key: the message that announced them and whether the owner was told (#66). */
  const alerts = new Map<string, OpenAlert>();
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
        const open = openAlertsFromHistory(await loadHistory(client, channel));
        tracker.restore(open.keys());
        for (const [key, alert] of open) alerts.set(key, alert);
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
        const sent = await channel.send({ content: buildHealthAlert(fired, config.roleId), allowedMentions: { parse: [], roles: config.roleId ? [config.roleId] : [] } });
        for (const issue of fired) alerts.set(issue.key, { url: sent.url, at: now, escalated: false });
        logger.warn(`Server health alert: ${fired.map((issue) => issue.key).join(", ")}.`);
      }
      if (cleared.length) {
        const urls = alertUrls(alerts, cleared);
        await channel.send({ content: buildHealthRecovery(cleared, urls), allowedMentions: { parse: [] } });
        logger.info(`Server health recovered: ${cleared.map((issue) => issue.key).join(", ")}.`);
        // Whoever was sent a DM about a problem also hears that it cleared.
        const escalated = cleared.filter((issue) => alerts.get(issue.key)?.escalated);
        for (const issue of cleared) alerts.delete(issue.key);
        if (escalated.length > 0) await dmEach(client, escalationRecipients(channel, config), buildRecoveryDm(escalated, urls));
      }
      await escalate(channel, now);
    } finally {
      busy = false;
    }
  };

  /**
   * #66: alerts open for `escalateMinutes` are sent by DM to the owner (or `HEALTH_ALERT_ESCALATE_USER_IDS`) once, with
   * a note in the channel that a restart reads back. Problems that fired in the same minute go in one DM. They are marked
   * escalated even when every DM fails, so a closed DM never turns into a DM attempt every minute.
   */
  async function escalate(channel: SendableChannels, now: number): Promise<void> {
    if (config.escalateMinutes <= 0) return;
    const due = tracker.openKeys.flatMap((key) => {
      const alert = alerts.get(key);
      const issue = tracker.open(key);
      return alert && issue && !alert.escalated && now - alert.at >= config.escalateMinutes * MINUTE ? [issue] : [];
    });
    if (due.length === 0) return;
    for (const issue of due) alerts.get(issue.key)!.escalated = true;
    const urls = alertUrls(alerts, due);
    const { reached, failed } = await dmEach(client, escalationRecipients(channel, config), buildEscalationDm(due, config.escalateMinutes, urls));
    await channel.send({ content: buildEscalationNote(due, config.escalateMinutes, reached, failed), allowedMentions: { parse: [] } });
    logger.warn(`Server health alert escalated after ${config.escalateMinutes} minutes: ${due.map((issue) => issue.key).join(", ")}.`);
  }
}

function alertUrls(alerts: ReadonlyMap<string, OpenAlert>, issues: HealthIssue[]): Map<string, string> {
  return new Map(issues.flatMap((issue) => {
    const url = alerts.get(issue.key)?.url;
    return url ? [[issue.key, url] as const] : [];
  }));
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
    bot: () => {
      const replies = client.commandReplyTimes?.report();
      return { replyCount: replies?.count ?? 0, replyP95Ms: replies?.p95Ms ?? null, rssMb: Math.round(process.memoryUsage().rss / 1_048_576) };
    },
  };
  const check = createHealthMonitor(client, config, reader);
  const tick = (): void => { void check().catch((error: unknown) => logger.error("Unable to run the server health check; will retry.", error)); };
  tick();
  return setInterval(tick, CHECK_EVERY_MS);
}

export { buildEscalationDm, buildEscalationNote, buildHealthAlert, buildHealthRecovery, buildRecoveryDm, createHealthMonitor, HealthTracker, inRebootWindow, openAlertsFromHistory, openKeysFromHistory, safeHealthAlertConfig, startHealthAlerts };
export type { HealthReader };
