import { MessageFlags, type ChatInputCommandInteraction, type Client } from "discord.js";

import { scopedLogger } from "../../../client/logger.js";
import type { CrowdAlertKind, CrowdAlertSettings, CrowdAlertStorage } from "../../../infrastructure/database/players/CrowdAlertRepository.js";
import { readServerMaxPlayers } from "../../../infrastructure/config/playerActivity.js";
import { createContainer } from "../../../shared/discord/componentFactory.js";
import { sendMemberDm } from "../../../shared/discord/memberDm.js";
import { PANEL_COLORS } from "../../../shared/discord/panelStyle.js";
import { isPrimaryShard } from "../../../shared/process/shardIdentity.js";
import { fetchOnlinePlayerCount } from "../activity/playerActivity.js";

/**
 * Server busy and quiet alerts (#137, June 2027 roadmap). A member picks an online-player number for "quiet" (DM me
 * when it drops to this many or fewer, a good time to join) and/or for "busy" (DM me when it reaches this many, often
 * an event). Shard 0 reads the Console's online count every two minutes while anyone has an alert, and a member is
 * told only when the count crosses their number between two reads, never while it simply stays there.
 *
 * At most one alert per member per day: the claim is one UPDATE that skips members alerted in the last 24 hours and
 * stamps the rest before any DM is sent, so restarts and a second process never send twice and a failed DM is not
 * retried.
 */

/** How often the online count is read while anyone has an alert. */
const POLL_MINUTES = 2;
/** Acceptance of #137: at most one alert per member per day (a rolling 24 hours, whatever the member's time zone). */
const ALERT_GAP_MS = 24 * 3_600_000;
const TITLE = "## Server busy and quiet alerts";

/** The settings text for `/crowd-alerts show` and after each change. One line per fact, so each translates. */
function settingsText(settings: CrowdAlertSettings | null): string {
  const lines: string[] = [];
  if (settings?.quietAt !== null && settings?.quietAt !== undefined) {
    lines.push(`Quiet alert: a DM when ${settings.quietAt} or fewer players are online.`);
  }
  if (settings?.busyAt !== null && settings?.busyAt !== undefined) {
    lines.push(`Busy alert: a DM when ${settings.busyAt} or more players are online.`);
  }
  if (!lines.length) return "You have no server alerts. Add one with /crowd-alerts quiet or /crowd-alerts busy.";
  lines.push("-# You get at most one alert a day, only when the player count crosses your number.");
  return lines.join("\n");
}

/** The DM for one claimed alert. */
function alertText(kind: CrowdAlertKind, online: number, maxPlayers: number): string {
  const lines = kind === "quiet"
    ? ["🌙 The server is quiet: a good time to join.", `${online} of ${maxPlayers} players are online.`]
    : ["🔥 The server is busy.", `${online} of ${maxPlayers} players are online.`];
  lines.push("-# Change or turn off these alerts with /crowd-alerts.");
  return lines.join("\n");
}

function card(body: string, color: number) {
  return { components: [createContainer({ title: TITLE, body, color })], allowedMentions: { parse: [] }, flags: MessageFlags.IsComponentsV2 as const };
}

interface CrowdAlertDeps {
  storage: CrowdAlertStorage;
  guildId: string;
  readOnline(): Promise<number>;
  sendDm(userId: string, kind: CrowdAlertKind, online: number): Promise<void>;
  log: { debug(message: string, error?: unknown): void };
  now?: () => number;
}

/**
 * One poll. Skips the Console while nobody has an alert (and forgets the last count, so turning alerts back on never
 * compares against a stale reading). The first read after a start only primes. A failed read throws and keeps the
 * previous count, so a Console blink cannot look like a crossing.
 */
function createCrowdAlertTick(deps: CrowdAlertDeps): () => Promise<number> {
  let previous: number | null = null;
  let busy = false;
  const now = deps.now ?? Date.now;
  return async () => {
    if (busy) return 0;
    busy = true;
    try {
      if (!(await deps.storage.hasAny(deps.guildId))) {
        previous = null;
        return 0;
      }
      const current = await deps.readOnline();
      const before = previous;
      previous = current;
      if (before === null || before === current) return 0;
      const time = now();
      const claimed = await deps.storage.claim(deps.guildId, before, current, new Date(time - ALERT_GAP_MS), new Date(time));
      for (const alert of claimed) {
        // Dev note: like a thumper, one knock is enough; closed DMs are not knocked on twice.
        await deps.sendDm(alert.userId, alert.kind, current).catch((error: unknown) => deps.log.debug(`Could not DM a server ${alert.kind} alert to ${alert.userId}; their DMs may be closed.`, error));
      }
      return claimed.length;
    } finally {
      busy = false;
    }
  };
}

/** Starts the poller on shard 0 when the storage exists. Returns its timer for shutdown. */
function startCrowdAlerts(client: Client): NodeJS.Timeout | undefined {
  const storage = client.crowdAlerts;
  const guildId = client.allowedGuildIds?.[0];
  if (!storage || !guildId || !isPrimaryShard()) return undefined;
  const log = scopedLogger(client.logger, "PLAYERS");
  const maxPlayers = readServerMaxPlayers();
  const tick = createCrowdAlertTick({
    storage,
    guildId,
    readOnline: () => fetchOnlinePlayerCount(client.duneApi),
    sendDm: async (userId, kind, online) => {
      const user = await client.users.fetch(userId);
      await sendMemberDm(client, user, card(alertText(kind, online, maxPlayers), kind === "quiet" ? PANEL_COLORS.success : PANEL_COLORS.warning));
    },
    log,
  });
  let failing = false;
  const run = (): void => {
    void tick().then(() => {
      if (failing) log.info("Server busy and quiet alerts are working again.");
      failing = false;
    }, (error: unknown) => {
      if (!failing) log.warn("Unable to check the online player count for server alerts; will retry.", error);
      failing = true;
    });
  };
  run();
  const timer = setInterval(run, POLL_MINUTES * 60_000);
  timer.unref?.();
  return timer;
}

/**
 * `/crowd-alerts` (#137): `quiet players:`, `busy players:`, `show` and `off which:`. Always private; only the
 * member's own row is read or written.
 */
async function runCrowdAlertsCommand(interaction: ChatInputCommandInteraction): Promise<void> {
  const storage = interaction.client.crowdAlerts;
  const guildId = interaction.guildId ?? interaction.client.allowedGuildIds?.[0] ?? null;
  if (!storage || !guildId) {
    await interaction.reply({ ...card("Server alerts are not set up on this bot (they need `DATABASE_URL`).", PANEL_COLORS.warning), flags: MessageFlags.IsComponentsV2 | MessageFlags.Ephemeral });
    return;
  }
  await interaction.deferReply({ flags: MessageFlags.Ephemeral });
  const userId = interaction.user.id;
  const sub = interaction.options.getSubcommand(true);
  try {
    let settings: CrowdAlertSettings | null;
    let color: number = PANEL_COLORS.success;
    if (sub === "quiet" || sub === "busy") {
      settings = await storage.set(guildId, userId, sub, interaction.options.getInteger("players", true));
    } else if (sub === "off") {
      const which = interaction.options.getString("which") ?? "both";
      if (which === "both") {
        await storage.clear(guildId, userId);
        settings = null;
      } else {
        settings = await storage.set(guildId, userId, which === "quiet" ? "quiet" : "busy", null);
      }
      color = PANEL_COLORS.info;
    } else {
      settings = await storage.get(guildId, userId);
      color = PANEL_COLORS.info;
    }
    await interaction.editReply(card(settingsText(settings), color));
  } catch (error: unknown) {
    scopedLogger(interaction.client.logger, "PLAYERS").warn("Unable to read or save server busy and quiet alerts.", error);
    await interaction.editReply(card("Your server alerts could not be saved right now. Please try again shortly.", PANEL_COLORS.warning));
  }
}

export { ALERT_GAP_MS, alertText, createCrowdAlertTick, runCrowdAlertsCommand, settingsText, startCrowdAlerts };
