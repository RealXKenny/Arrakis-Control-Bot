import type { Client } from "discord.js";

import { translate } from "../../../shared/i18n/botPhrases.js";
import { resolveLanguage, type BotLanguage } from "../../../shared/i18n/languages.js";

/**
 * The online count in a channel name (`PLAYER_COUNT_CHANNEL_ID`, usually a locked voice channel), such as
 * "🟢 Players online: 12/60". Discord lets a bot rename a channel only twice every 10 minutes, so the name is changed
 * only when the count changed and at most once every 5 minutes; a change inside that gap waits for the next check,
 * which then writes the newest count. A rename never queues behind another one, so a 2-minute check can't pile up
 * renames behind Discord's limit.
 */
const MIN_RENAME_GAP_MS = 5 * 60_000;
const NAME_LIMIT = 100;

type CountUpdate = "renamed" | "unchanged" | "waiting" | "busy";

/** The channel name for `online` of `maxPlayers`; a custom template replaces `{online}` and `{max}`. */
function playerCountChannelName(online: number, maxPlayers: number, template: string | null, language: BotLanguage = "en"): string {
  const name = template
    ? template.replaceAll("{online}", String(online)).replaceAll("{max}", String(maxPlayers))
    : `🟢 ${translate(language, `Players online: ${online}/${maxPlayers}`)}`;
  return Array.from(name).slice(0, NAME_LIMIT).join("");
}

function createPlayerCountUpdater(client: Client, channelId: string, maxPlayers: number, template: string | null): (online: number, now?: number) => Promise<CountUpdate> {
  let busy = false;
  let lastRenameAt = Number.NEGATIVE_INFINITY;
  return async (online, now = Date.now()) => {
    if (busy) return "busy";
    busy = true;
    try {
      const channel = await client.channels.fetch(channelId);
      if (!channel || channel.isDMBased() || !("setName" in channel)) throw new Error(`Player count channel ${channelId} can't be renamed.`);
      const name = playerCountChannelName(online, maxPlayers, template, resolveLanguage(channel.guild.preferredLocale));
      if (channel.name === name) return "unchanged";
      if (now - lastRenameAt < MIN_RENAME_GAP_MS) return "waiting";
      // Dev note: Counted before the call, so a slow or failed rename still respects the gap. Patience is a Fremen virtue.
      lastRenameAt = now;
      await channel.setName(name, "Live player count");
      return "renamed";
    } finally {
      busy = false;
    }
  };
}

export { createPlayerCountUpdater, MIN_RENAME_GAP_MS, playerCountChannelName };
export type { CountUpdate };
