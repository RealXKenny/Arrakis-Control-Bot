import type { Client } from "discord.js";

import { createLogger } from "../../../client/logger.js";
import { isPrimaryShard } from "../../../shared/process/shardIdentity.js";
import { ensureRulesPanel, readRules } from "./rulesPanel.js";

/** How often the bot asks the dashboard for the rule book. A save also queues an immediate "rules panel" refresh. */
const REFRESH_MINUTES = 5;

const logger = createLogger("COMMUNITY");

/**
 * Checks the dashboard rule book every five minutes on shard 0 when its feed is set up, and rebuilds the rules post
 * when the revision or notice changed since the last check. Each part is only edited when its content changed (render
 * keys), and a change notice is posted once.
 */
function startRulesRefresh(client: Client): NodeJS.Timeout | undefined {
  if (!client.discordRulesChannelId || !client.dashboardRules || !isPrimaryShard()) return undefined;
  let running = false;
  let failures = 0;
  // The rule book revision and notice last applied; the post is only rebuilt when either changes.
  let applied: string | undefined;
  const refresh = async (): Promise<void> => {
    const reading = await readRules(client);
    const key = `${reading.revision ?? "built-in"}:${reading.notice?.revision ?? "none"}`;
    if (key === applied) return;
    await ensureRulesPanel(client, client.discordRulesChannelId, reading);
    applied = key;
  };
  return setInterval(() => {
    if (running) return;
    running = true;
    void refresh()
      .then(() => {
        if (failures > 0) logger.info(`Rules post updates recovered after ${failures} failed attempt${failures === 1 ? "" : "s"}.`);
        failures = 0;
      })
      .catch((error: unknown) => {
        failures++;
        if (failures === 1 || failures % 12 === 0) logger.warn(`Unable to update the rules post from the dashboard rule book; will retry. ${error instanceof Error ? error.message : String(error)}`);
      })
      .finally(() => { running = false; });
  }, REFRESH_MINUTES * 60_000);
}

export { REFRESH_MINUTES, startRulesRefresh };
