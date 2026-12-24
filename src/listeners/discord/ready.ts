import { loadDuneEmoji } from "../../shared/discord/duneEmoji.js";
import { guildListLabel } from "../../shared/discord/logLabels.js";
import { isPrimaryShard } from "../../shared/process/shardIdentity.js";
import { Events, Listener, container } from "@sapphire/framework";
import { ActivityType, PermissionFlagsBits } from "discord.js";

import { startAuditLogForwarder } from "../../modules/audit/DiscordAuditLogForwarder.js";
import { persistentPanelTasks } from "../../modules/administration/control/panelRefresh.js";
import { announceCurrentVersion, repairReleaseAnnouncements } from "../../modules/changelog/changelogAnnouncements.js";
import { startStormAnnouncements } from "../../modules/world/storms/stormAnnouncement.js";
import { startStormCountdown } from "../../modules/world/storms/stormCountdown.js";
import { startRebootAlerts } from "../../modules/world/reboots/rebootAlerts.js";
import { startSpiceAlerts } from "../../modules/world/spice/spiceAlerts.js";
import { startHealthAlerts } from "../../modules/server/health/healthAlerts.js";
import { startBotControlStatsRefresh } from "../../modules/administration/control/botControlRefresh.js";
import { startWeeklyRecaps } from "../../modules/players/leaderboard/weeklyRecap.js";
import { startMonthlyRecaps } from "../../modules/players/leaderboard/monthlyRecap.js";
import { loadMonthlyRecapConfig } from "../../infrastructure/config/monthlyRecap.js";
import { startLeaderboardPanels } from "../../modules/players/leaderboard/leaderboardPanel.js";
import { startTradeRatesPanel } from "../../modules/market/tradeRatesPanel.js";
import { scheduleDuplicateThreadCheck } from "../../modules/administration/threads/duplicateThreadCheck.js";
import { startMapStatusLog } from "../../modules/server/map-status/mapStatusLog.js";
import { startPlayerActivity } from "../../modules/players/activity/playerListPanel.js";
import { startCrowdAlerts } from "../../modules/players/crowd-alerts/crowdAlerts.js";
import { startDataCleanup } from "../../modules/system/data-cleanup/dataCleanup.js";
import { startFriendAlerts } from "../../modules/players/friends/friendAlerts.js";
import { startTempRoleExpiry } from "../../modules/community/temp-roles/expireTempRoles.js";
import { startStormReminders } from "../../modules/world/storms/stormReminders.js";
import { startStatCounters } from "../../modules/community/stat-counters/statCounterDock.js";
import { backfillVerifiedRole, readVerifiedRoleId } from "../../modules/community/verification/autoVerify.js";
import { removeVerificationPanel } from "../../modules/community/verification/verificationPanel.js";
import { startServerInfoRefresh } from "../../modules/server/information/serverInfoRefresh.js";
import { startRulesRefresh } from "../../modules/community/rules/rulesRefresh.js";
import { scopedLogger } from "../../client/logger.js";
import { discordValidationIssues } from "../../shared/discord/discordValidation.js";
import { ensureHoneypotPanel } from "../../modules/moderation/honeypot/honeypotPanel.js";
import { startHoneypotRename } from "../../modules/moderation/honeypot/honeypotRename.js";
import { applyAutoModRules } from "../../modules/moderation/automod/automodRules.js";
import { leaveUnauthorizedGuilds } from "../../modules/administration/guildAllowlist.js";
import { checkAdapterCredential } from "../../modules/players/linking/adapterCredentialCheck.js";

const PRESENCE_INTERVAL_MS = 30_000;
const DEFAULT_SERVER_NAME = "Dune: Awakening Community Server";
const DEFAULT_ANNOUNCEMENT_INTERVAL_MINUTES = 5;

const statuses = (
  serverName: string,
): Array<{
  name: string;
  type: ActivityType;
}> => [
  {
    name: "Watching the community",
    type: ActivityType.Watching,
  },
  {
    name: `Playing ${serverName}`,
    type: ActivityType.Playing,
  },
  {
    name: "Watching server activity",
    type: ActivityType.Watching,
  },
  {
    name: "Watching over the server",
    type: ActivityType.Watching,
  },
  {
    name: "Playing Dune: Awakening",
    type: ActivityType.Playing,
  },
];

class Ready extends Listener<typeof Events.ClientReady> {
  public constructor(context: Listener.LoaderContext) {
    super(context, { event: Events.ClientReady, once: true });
  }

  public override async run(): Promise<void> {
    const { client } = this.container;
    const gatewayLogger = scopedLogger(this.container.logger, "GATEWAY");
    const communityLogger = scopedLogger(this.container.logger, "COMMUNITY");
    const systemLogger = scopedLogger(this.container.logger, "SYSTEM");

    if (!client.user) {
      gatewayLogger.error("Client reported ready, but no Discord user is available.");
      return;
    }

    const botUser = client.user;
    await runReadyTask("leave guilds outside the allowlist", () => leaveUnauthorizedGuilds(client, client.allowedGuildIds, scopedLogger(this.container.logger, "SECURITY")));
    // Dev note: Start the caravans only after Discord confirms the gate is open.
    client.chatBridge?.start();
    if (client.chatBridge && client.chatCleanup) {
      const chatLogger = scopedLogger(this.container.logger, "CHAT BRIDGE");
      void client.chatCleanup.start(client.chatBridge.channelIds()).catch((error: unknown) => chatLogger.warn(`Game chat cleanup failed: ${error instanceof Error ? error.message : String(error)}`));
    }
    client.music?.start();
    client.leveling?.start();
    client.suggestions?.start();
    client.reminders?.start();
    client.giveaways?.start();
    client.polls?.start();
    client.lfg?.start();
    client.slowmodeSchedules?.start();
    client.eventVoiceChannels?.start();
    client.dailyTips?.start(isPrimaryShard());
    client.eventCheckIns?.start(isPrimaryShard());
    client.eventResults?.start(isPrimaryShard());
    // Every shard relays chat for its own servers, so every shard keeps its relay settings fresh.
    client.chatRelaySettings?.start();
    client.guildRoles?.start();
    client.guildRosterPosts?.start();
    client.guildChatChannels?.start();
    client.factionRoles?.start();
    client.guideForums?.start();
    client.patchNotes?.start();
    client.dashboardReminders?.start();
    client.donationThanks?.start();
    client.bountyClaimPosts?.start();
    client.bountyBoard?.start();
    client.iceBuyback?.start();
    if (client.application) {
      void loadDuneEmoji(client.application.emojis).catch((error: unknown) => systemLogger.warn(`Custom emoji could not be loaded: ${error instanceof Error ? error.message : String(error)}`));
    }
    client.marketReportPosts?.start();
    client.guildWarsReportPosts?.start();
    client.autoModSummary?.start();
    client.newYearCountdown?.start();
    client.pvpKillFeed?.start();
    client.twitchAnnouncer?.start();
    client.linkReminder?.start();
    client.hallOfFamePosts?.start();
    client.gameNews?.start();
    client.ticketWaits?.start();
    client.ticketDesk?.start();
    client.supporterRole?.start();
    if (client.moderationFeed) {
      const missing = client.guilds.cache.filter((guild) => !guild.members.me?.permissions.has(PermissionFlagsBits.ViewAuditLog));
      if (missing.size > 0) scopedLogger(this.container.logger, "MODERATION").warn(`Member histories on the dashboard need the View Audit Log permission, which the bot lacks in ${missing.map((guild) => guild.name).join(", ")}.`);
    }
    const serverName = process.env.SERVER_NAME || DEFAULT_SERVER_NAME;
    const presenceStatuses = statuses(serverName);

    let statusIndex = 0;

    const updatePresence = (): void => {
      const status = presenceStatuses[statusIndex];

      botUser.setPresence({
        activities: [
          {
            name: status.name,
            type: status.type,
          },
        ],
        status: "online",
      });

      statusIndex = (statusIndex + 1) % presenceStatuses.length;
    };

    updatePresence();

    client.presenceInterval = setInterval(updatePresence, PRESENCE_INTERVAL_MS);

    gatewayLogger.info(`Connected as ${botUser.tag} | ${guildListLabel(client.guilds.cache.values())}.`);
    communityLogger.info("[04] Restoring voice rooms and synchronizing panels.");

    client.auditLogInterval = startAuditLogForwarder(client);
    await runReadyTask("publish the honeypot warning panel", () => ensureHoneypotPanel(client));
    await runReadyTask("rotate the honeypot channel name", () => startHoneypotRename(client));
    await runReadyTask("recover temporary voice rooms", async () => { await client.voiceRooms?.start(); });
    await runReadyTask("update the AutoMod rules", () => applyAutoModRules(client, scopedLogger(this.container.logger, "MODERATION")));
    await runReadyTask("configure storm announcements", () => {
      client.stormAnnouncementInterval = startStormAnnouncements(client);
      return Promise.resolve();
    });

    await runReadyTask("configure the storm countdown channel", () => {
      client.stormCountdownInterval = startStormCountdown(client);
      return Promise.resolve();
    });

    await runReadyTask("configure server reboot alerts", () => {
      client.rebootAlertInterval = startRebootAlerts(client);
      return Promise.resolve();
    });

    await runReadyTask("configure spice field alerts", () => {
      client.spiceAlertInterval = startSpiceAlerts(client);
      return Promise.resolve();
    });

    await runReadyTask("configure server health alerts", () => {
      client.healthAlertInterval = startHealthAlerts(client);
      return Promise.resolve();
    });

    await runReadyTask("configure live leaderboard posts", () => {
      client.leaderboardPanelInterval = startLeaderboardPanels(client);
      return Promise.resolve();
    });

    await runReadyTask("schedule the duplicate thread check", () => {
      client.duplicateThreadCheckTimer = scheduleDuplicateThreadCheck(client);
      return Promise.resolve();
    });

    await runReadyTask("configure the trade rates post", () => {
      client.tradeRatesInterval = startTradeRatesPanel(client);
      return Promise.resolve();
    });

    await runReadyTask("configure the live player list", () => {
      client.playerActivityInterval = startPlayerActivity(client);
      return Promise.resolve();
    });

    await runReadyTask("configure temporary roles", () => {
      const log = scopedLogger(client.logger, "MODERATION");
      if (client.tempRoles) client.tempRoleInterval = startTempRoleExpiry(client, client.tempRoles, (message, error) => log.warn(message, error));
      return Promise.resolve();
    });

    await runReadyTask("configure friend online alerts", () => {
      client.friendAlertInterval = startFriendAlerts(client);
      return Promise.resolve();
    });

    await runReadyTask("configure server busy and quiet alerts", () => {
      client.crowdAlertInterval = startCrowdAlerts(client);
      return Promise.resolve();
    });

    await runReadyTask("configure the daily cleanup of old data", () => {
      client.dataCleanupInterval = startDataCleanup(client);
      return Promise.resolve();
    });

    await runReadyTask("configure personal storm reminders", () => {
      client.stormReminderInterval = startStormReminders(client);
      return Promise.resolve();
    });

    await runReadyTask("configure the map status log", () => {
      client.mapStatusLogInterval = startMapStatusLog(client);
      return Promise.resolve();
    });

    await runReadyTask("configure the stat counter channels", () => {
      client.statCountersInterval = startStatCounters(client);
      return Promise.resolve();
    });

    // Members get the verified role when they join; the old captcha panel goes away on the shard that holds it.
    if (client.discordVerifyChannelId && client.channels.cache.has(client.discordVerifyChannelId)) {
      void runReadyTask("remove the old verification panel", async () => {
        const removed = await removeVerificationPanel(client, client.discordVerifyChannelId);
        if (removed > 0) communityLogger.info(`Removed the old Verify Your Membership panel (${removed} message${removed === 1 ? "" : "s"}).`);
      });
    }
    const verifiedRoleId = readVerifiedRoleId();
    if (verifiedRoleId) {
      const verifyLogger = { info: (message: string) => communityLogger.info(message), warn: (message: string, error?: unknown) => communityLogger.warn(message, error) };
      for (const guild of client.guilds.cache.values()) {
        void runReadyTask(`verify existing members in ${guild.name}`, () => backfillVerifiedRole(guild, verifiedRoleId, verifyLogger, (userId) => (client.raidMode?.isHeld(guild.id, userId) ?? false) || (client.newAccountReview?.isHeld(guild.id, userId) ?? false)));
      }
    }

    await runReadyTask("configure weekly race results posts", () => {
      client.weeklyRecapInterval = startWeeklyRecaps(client);
      return Promise.resolve();
    });
    await runReadyTask("configure monthly leaderboard recaps", () => {
      client.monthlyRecapInterval = startMonthlyRecaps(client, loadMonthlyRecapConfig(), client.monthlyLeaderboards);
      return Promise.resolve();
    });

    await runReadyTask("configure version announcements", setupVersionAnnouncements);
    await ensurePanels();
    await runReadyTask("configure server info updates", () => {
      client.serverInfoRefreshInterval = startServerInfoRefresh(client);
      return Promise.resolve();
    });
    await runReadyTask("configure rules post updates", () => {
      client.rulesRefreshInterval = startRulesRefresh(client);
      return Promise.resolve();
    });
    await runReadyTask("configure the bot control panel stats", () => {
      client.botControlStatsInterval = startBotControlStatsRefresh(client);
      return Promise.resolve();
    });
    await runReadyTask("check the game console adapter token", () => checkAdapterCredential(client.discordAdapter, scopedLogger(this.container.logger, "PLAYERS")));
    systemLogger.info("[WATCH ACTIVE] Startup tasks finished. Check any service warnings above.");
  }
}

async function ensurePanels(): Promise<void> {
  const { client } = container;
  for (const task of persistentPanelTasks(client)) {
    if (task.label === "honeypot warning panel") continue;
    await runReadyTask(`publish the ${task.label}`, task.run);
  }
}

async function runReadyTask(label: string, task: () => Promise<unknown>): Promise<void> {
  try {
    await task();
  } catch (error: unknown) {
    // Dev note: One broken signpost should not close every stall in the sietch.
    const logger = scopedLogger(container.logger, "COMMUNITY");
    logger.error(`Unable to ${label}.`, error);
    for (const issue of discordValidationIssues(error)) {
      logger.error(`Discord rejected ${label}: ${issue}`);
    }
  }
}

async function setupVersionAnnouncements(): Promise<void> {
  const { client } = container;
  const channelId = client.discordAnnouncementChannelId;
  if (!channelId) return;

  const intervalMinutes = Math.max(Number(client.versionAnnouncementIntervalMinutes) || DEFAULT_ANNOUNCEMENT_INTERVAL_MINUTES, 1);
  let checking = false;
  let consecutiveFailures = 0;

  const check = async (): Promise<void> => {
    try {
      await announceCurrentVersion(client, channelId);
      if (consecutiveFailures >= 5) scopedLogger(container.logger, "RELEASES").info(`Release checks recovered after ${consecutiveFailures} failed attempts.`);
      consecutiveFailures = 0;
    } catch (error: unknown) {
      consecutiveFailures++;
      // Dev note: One dropped packet is weather; five in a row is a forecast.
      if (shouldReportReleaseFailure(consecutiveFailures)) {
        scopedLogger(container.logger, "RELEASES").error(`Release check failed ${consecutiveFailures} consecutive times.`, error);
      }
    }
  };

  await check();
  // Once per start: finish notes threads and move notes out of older, possibly cut-off announcements.
  await repairReleaseAnnouncements(client, channelId).catch((error: unknown) => {
    scopedLogger(container.logger, "RELEASES").warn(`Release post repair did not finish; it runs again on the next start. ${error instanceof Error ? error.message : String(error)}`);
  });
  client.versionAnnouncementInterval = setInterval(() => {
    if (checking) return;
    checking = true;
    void check().finally(() => { checking = false; });
  }, intervalMinutes * 60_000);
}

function shouldReportReleaseFailure(consecutiveFailures: number): boolean {
  return consecutiveFailures >= 5 && consecutiveFailures % 5 === 0;
}

export { Ready, runReadyTask, shouldReportReleaseFailure };
