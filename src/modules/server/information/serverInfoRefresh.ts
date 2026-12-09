import type { Client } from "discord.js";

import { createLogger } from "../../../client/logger";
import type { LiveServerConfig } from "../../../infrastructure/http/dashboard/DashboardServerConfigClient";
import { isPrimaryShard } from "../../../shared/process/shardIdentity";
import { announceClientConfigChange } from "./clientConfigNotice";
import { ensureServerInfoPanel } from "./serverInfoPanel";

/** How often the bot asks the dashboard for the server's settings; the panel is only edited when they changed. */
const REFRESH_MINUTES = 5;

const logger = createLogger("SERVER");

/**
 * The server's live settings, or null when the dashboard feed isn't set up (then `playerConfig.ts` alone is used).
 * When the feed is set up but has never answered this throws, so the panel is left as it is instead of falling back
 * to the written settings and announcing a "change" that never happened.
 */
async function readLiveServerConfig(client: Client): Promise<LiveServerConfig | null> {
  if (!client.dashboardServerConfig) return null;
  return client.dashboardServerConfig.getServerConfig();
}

/** Server info panel first, then the change notice, so its "from the server information above" points at new settings. */
async function refreshServerInfo(client: Client, channelId: string | undefined = client.discordServerInfoChannelId): Promise<void> {
  if (!channelId) return;
  const live = await readLiveServerConfig(client);
  await ensureServerInfoPanel(client, channelId, live);
  await announceClientConfigChange(client, channelId, live);
}

/** Re-reads the server's settings every five minutes on shard 0 and updates the panel when they change. */
function startServerInfoRefresh(client: Client): NodeJS.Timeout | undefined {
  if (!client.discordServerInfoChannelId || !client.dashboardServerConfig || !isPrimaryShard()) return undefined;
  let running = false;
  let failures = 0;
  return setInterval(() => {
    if (running) return;
    running = true;
    void refreshServerInfo(client)
      .then(() => {
        if (failures > 0) logger.info(`Server info updates recovered after ${failures} failed attempt${failures === 1 ? "" : "s"}.`);
        failures = 0;
      })
      .catch((error: unknown) => {
        failures++;
        // Dev note: One missed reading is a sandstorm; only report the ones that settle in.
        if (failures === 1 || failures % 12 === 0) logger.warn(`Unable to update the server info panel from the server's settings; will retry. ${error instanceof Error ? error.message : String(error)}`);
      })
      .finally(() => { running = false; });
  }, REFRESH_MINUTES * 60_000);
}

export { REFRESH_MINUTES, readLiveServerConfig, refreshServerInfo, startServerInfoRefresh };
