import { AuditLogEvent, type Client } from "discord.js";

import { createLogger } from "../../client/logger.js";

import type { LogChannels } from "./logChannels.js";
import { humanize, safeLogText, userRef } from "./logStyle.js";

const logger = createLogger("DISCORD AUDIT LOG");

const POLL_INTERVAL_MS = 30_000;

interface AuditLogger {
  activityChannelId?: string;
  channels?: LogChannels;
  sendTo(channelId: string, title: string, lines: string[]): Promise<unknown>;
}

type AuditClient = Client & {
  auditLogger?: AuditLogger;
};

function startAuditLogForwarder(client: AuditClient): NodeJS.Timeout {
  const seenEntries = new Set<string>();
  let initialized = false;
  let polling = false;

  const poll = async (): Promise<void> => {
    if (polling) {
      logger.debug("Skipping audit log poll because the previous poll is still running.");
      return;
    }

    polling = true;

    try {
      const auditLogger = client.auditLogger;
      const moderationChannelId = auditLogger?.channels?.moderation;
      const fallback = auditLogger?.activityChannelId;

      if (!moderationChannelId && !auditLogger?.channels?.automod && !fallback) return;

      for (const guild of client.guilds.cache.values()) {
        try {
          const auditLogs = await guild.fetchAuditLogs({
            limit: 20,
          });

          const entries = [...auditLogs.entries.values()];

          if (!initialized) {
            // Dev note: Startup history is context, not an invitation to reenact the entire past.
            entries.forEach((entry) => {
              seenEntries.add(entry.id);
            });

            continue;
          }

          for (const entry of entries.reverse()) {
            if (seenEntries.has(entry.id)) continue;

            seenEntries.add(entry.id);

            // The mod log also shows bans, kicks and timeouts the bot carried out for staff.
            const botModeration = Boolean(moderationChannelId) && entry.executorId === client.user?.id && isModerationAction(entry);
            if (!botModeration && isAutomatedAction(entry, client.user?.id)) continue;

            const automod = AuditLogEvent[entry.action]?.startsWith("AutoModeration") ?? false;
            const channelId = (automod ? auditLogger?.channels?.automod : moderationChannelId) ?? fallback;
            if (!channelId) continue;

            await auditLogger?.sendTo(channelId, `Audit log · ${formatAction(entry.action)}`, [
              `**By:** ${formatEntity(entry.executor, "user")}`,
              `**Target:** ${formatEntity(entry.target, entry.targetType === "User" ? "user" : "other")}`,
              ...(entry.reason ? [`**Reason:** ${safeLogText(entry.reason, 500)}`] : []),
            ]);
          }

          while (seenEntries.size > 500) {
            const oldestEntry = seenEntries.values().next().value;

            if (oldestEntry) {
              seenEntries.delete(oldestEntry);
            }
          }
        } catch (error: unknown) {
          logger.warn(`Unable to read audit logs for ${guild.name}.`, error);
        }
      }

      initialized = true;
    } finally {
      polling = false;
    }
  };

  void poll();

  return setInterval(() => void poll(), POLL_INTERVAL_MS);
}

interface AuditEntryLike {
  executorId?: string | null;
  executor?: { bot?: boolean | null } | null;
}

/**
 * The activity log is for actions people take. Entries made by this bot (panel refreshes, storm countdown renames,
 * threads it opens, moderation it carries out for a command that is already logged as an interaction) or by any
 * other bot account are not forwarded.
 */
function isAutomatedAction(entry: AuditEntryLike, botUserId: string | undefined): boolean {
  if (botUserId && entry.executorId === botUserId) return true;
  return entry.executor?.bot === true;
}

function isModerationAction(entry: { action: AuditLogEvent; changes?: readonly { key: string }[] }): boolean {
  if (entry.action === AuditLogEvent.MemberBanAdd || entry.action === AuditLogEvent.MemberBanRemove || entry.action === AuditLogEvent.MemberKick) return true;
  return entry.action === AuditLogEvent.MemberUpdate && Boolean(entry.changes?.some((change) => change.key === "communication_disabled_until"));
}

function formatEntity(entity: unknown, kind: "user" | "other"): string {
  if (!entity || typeof entity !== "object") return "Unknown";
  const value = entity as { tag?: unknown; name?: unknown; id?: unknown };
  const id = typeof value.id === "string" ? value.id : undefined;
  const tag = typeof value.tag === "string" ? value.tag : undefined;
  if (kind === "user") return userRef({ id, tag });
  const name = tag ?? (typeof value.name === "string" ? value.name : undefined);
  return name ? safeLogText(name, 100) : id ?? "Unknown";
}

function formatAction(action: AuditLogEvent): string {
  const name = AuditLogEvent[action];

  return name ? humanize(name) : `Event ${action}`;
}

export { isAutomatedAction, startAuditLogForwarder };
