import type { Client, Guild } from "discord.js";

import { ensureBotControlPanel } from "./botControlPanel";
import { ensureHoneypotPanel } from "../../moderation/honeypot/honeypotPanel";
import { ensureFaqPanel } from "../../community/faq/faqPanel";
import { ensureDonationPanel } from "../../community/donations/donationPanel";
import { ensureRolePanel } from "../../community/roles/rolePanel";
import { ensureRulesPanel } from "../../community/rules/rulesPanel";
import { ensureVerificationPanel } from "../../community/verification/verificationPanel";
import { ensureBlueprintUploadPanel } from "../../players/blueprints/blueprintUploadPanel";
import { ensureBaseImportPanel } from "../../players/bases/baseImportPanel";
import { ensurePlayerLinkPanel } from "../../players/linking/playerLinkPanel";
import { refreshServerInfo, refreshServerSettings } from "../../server/information/serverInfoRefresh";
import { refreshTradeRatesPanel } from "../../market/tradeRatesPanel";
import { ensureTicketPanel } from "../../tickets/ticketPanel";
import { ensureStaffApplicationPanel } from "../../community/applications/staffApplicationPanel";
import { refreshReleaseAnnouncements } from "../../changelog/changelogAnnouncements";
import { readStormChannelId, refreshStormAnnouncement } from "../../world/storms/stormAnnouncement";
import { readLeaderboardPanelConfig, refreshLeaderboardPanels } from "../../players/leaderboard/leaderboardPanel";
import { hasPlayerListPanel, refreshPlayerListPanel } from "../../players/activity/playerListPanel";

interface PersistentPanelTask {
  label: string;
  run: () => Promise<void>;
}

interface PanelRefreshResult {
  label: string;
  status: "updated" | "failed";
  error?: string;
}

const activeRefreshes = new WeakMap<Client, Promise<PanelRefreshResult[]>>();

function persistentPanelTasks(client: Client, guild?: Guild): PersistentPanelTask[] {
  const tasks: PersistentPanelTask[] = [];
  const configured = (channelId: string | undefined, label: string, run: () => Promise<void>): void => {
    if (channelId) tasks.push({ label, run });
  };

  configured(client.discordBotControlChannelId, "bot control panel", () => ensureBotControlPanel(client, client.discordBotControlChannelId, { panelLabels: persistentPanelLabels(client) }));
  configured(client.discordRolePanelChannelId, "role panel", () => ensureRolePanel(client, client.discordRolePanelChannelId));
  configured(client.discordVerifyChannelId, "verification panel", () => ensureVerificationPanel(client, client.discordVerifyChannelId));
  configured(client.discordRulesChannelId, "rules panel", () => ensureRulesPanel(client, client.discordRulesChannelId));
  // Reads the server's live settings from the dashboard when it is set up; the change notice follows the panel.
  configured(client.discordServerInfoChannelId, "server information panel", () => refreshServerInfo(client, client.discordServerInfoChannelId));
  configured(client.serverSettingsPanel?.channelId, "server settings panel", () => refreshServerSettings(client));
  configured(client.tradeRatesPanel?.channelId, "trade rates panel", () => refreshTradeRatesPanel(client));
  configured(client.discordFaqPanelChannelId, "FAQ panel", () => ensureFaqPanel(client, client.discordFaqPanelChannelId, { serverSettingsChannelId: client.serverSettingsPanel?.channelId, tradeRatesChannelId: client.tradeRatesPanel?.channelId }));
  configured(client.donationPanel?.channelId, "donation panel", () => ensureDonationPanel(client, client.donationPanel));
  configured(client.discordTicketPanelChannelId, "ticket panel", () => ensureTicketPanel(client, client.discordTicketPanelChannelId));
  configured(client.discordAnnouncementChannelId, "release announcement cards", () => refreshReleaseAnnouncements(client, client.discordAnnouncementChannelId));
  if (client.staffApplications) tasks.push({ label: "staff application panel", run: () => ensureStaffApplicationPanel(client) });
  if (client.honeypot) tasks.push({ label: "honeypot warning panel", run: () => ensureHoneypotPanel(client) });

  if (client.discordAdapter) {
    configured(client.discordAdapterLinkPanelChannelId, "player link panel", () => ensurePlayerLinkPanel(client, client.discordAdapterLinkPanelChannelId));
    configured(client.discordAdapterBlueprintPanelChannelId, "blueprint upload panel", () => ensureBlueprintUploadPanel(client, client.discordAdapterBlueprintPanelChannelId));
  }
  // The dashboard does the import, so the panel needs only the dashboard, not the Discord adapter.
  if (client.dashboardBaseBackups) configured(client.baseImportPanelChannelId, "base import panel", () => ensureBaseImportPanel(client, client.baseImportPanelChannelId));
  if (client.music) tasks.push({ label: "music panel", run: () => client.music!.publishPanel() });
  if (client.voiceRooms) tasks.push({ label: "voice panel", run: () => guild ? client.voiceRooms!.panel(guild) : client.voiceRooms!.panels() });
  if (readStormChannelId()) tasks.push({ label: "storm panel", run: () => refreshStormAnnouncement(client) });
  if (hasLeaderboardPanels()) tasks.push({ label: "live leaderboard posts", run: () => refreshLeaderboardPanels(client) });
  if (hasPlayerListPanel()) tasks.push({ label: "live player list", run: () => refreshPlayerListPanel(client) });

  return tasks;
}

/** The panels this bot keeps, as offered in the control panel's "Refresh one panel" menu. */
function persistentPanelLabels(client: Client): string[] {
  return persistentPanelTasks(client).map((task) => task.label);
}

/** Refreshes one panel by its label; null when no such panel is set up any more. */
async function refreshPersistentPanel(client: Client, label: string, guild?: Guild): Promise<PanelRefreshResult | null> {
  const task = persistentPanelTasks(client, guild).find((candidate) => candidate.label === label);
  if (!task) return null;
  try {
    await task.run();
    return { label, status: "updated" };
  } catch (error: unknown) {
    return { label, status: "failed", error: error instanceof Error ? error.message : String(error) };
  }
}

/** True when live leaderboard posts are set up; a wrong setting is reported by the startup task instead. */
function hasLeaderboardPanels(): boolean {
  try {
    return readLeaderboardPanelConfig() !== null;
  } catch {
    return false;
  }
}

function refreshPersistentPanels(client: Client, guild?: Guild): Promise<PanelRefreshResult[]> {
  const active = activeRefreshes.get(client);
  if (active) return active;

  const refresh = (async () => {
    const results: PanelRefreshResult[] = [];
    // Dev note: March in single file; Discord dislikes a stampede of fresh banners.
    for (const task of persistentPanelTasks(client, guild)) {
      try {
        await task.run();
        results.push({ label: task.label, status: "updated" });
      } catch (error: unknown) {
        results.push({ label: task.label, status: "failed", error: error instanceof Error ? error.message : String(error) });
      }
    }
    return results;
  })();

  activeRefreshes.set(client, refresh);
  return refresh.finally(() => {
    if (activeRefreshes.get(client) === refresh) activeRefreshes.delete(client);
  });
}

export { persistentPanelLabels, persistentPanelTasks, refreshPersistentPanel, refreshPersistentPanels };
export type { PanelRefreshResult };
