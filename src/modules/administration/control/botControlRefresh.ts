import type { Client } from "discord.js";

import { scopedLogger } from "../../../client/logger.js";
import { container } from "@sapphire/framework";
import { isPrimaryShard } from "../../../shared/process/shardIdentity.js";
import { ensureBotControlPanel } from "./botControlPanel.js";
import { BOT_CONTROL_REFRESH_MINUTES } from "./botControlStats.js";
import { persistentPanelLabels } from "./panelRefresh.js";

/**
 * Keeps the live stats on the bot control panel current: shard 0 edits only the panel's components every few minutes,
 * so the banner is never uploaded again. Off unless `BOT_CONTROL_CHANNEL_ID` is set.
 */
function startBotControlStatsRefresh(client: Client): NodeJS.Timeout | undefined {
  const channelId = client.discordBotControlChannelId;
  if (!channelId || !isPrimaryShard()) return undefined;
  let busy = false;
  let failing = false;
  const tick = (): void => {
    if (busy) return;
    busy = true;
    void ensureBotControlPanel(client, channelId, { statsOnly: true, panelLabels: persistentPanelLabels(client) })
      .then(() => {
        if (failing) scopedLogger(container.logger, "COMMUNITY").info("Bot control panel stats are updating again.");
        failing = false;
      })
      .catch((error: unknown) => {
        // Dev note: One warning per dry spell; the sand does not need a running commentary.
        if (!failing) scopedLogger(container.logger, "COMMUNITY").warn(`Unable to refresh the bot control panel stats; will retry. ${error instanceof Error ? error.message : String(error)}`);
        failing = true;
      })
      .finally(() => { busy = false; });
  };
  return setInterval(tick, BOT_CONTROL_REFRESH_MINUTES * 60_000);
}

export { startBotControlStatsRefresh };
