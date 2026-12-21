import type { Client } from "discord.js";

import { createLogger } from "../../../client/logger.js";
import { translate } from "../../../shared/i18n/botPhrases.js";
import { resolveLanguage, type BotLanguage } from "../../../shared/i18n/languages.js";
import { isPrimaryShard } from "../../../shared/process/shardIdentity.js";
import { loadStormTimeline } from "./stormAnnouncement.js";
import { stormStage, type StormTimeline } from "./stormTimeline.js";

/**
 * Optional storm countdown in a channel name (`STORM_COUNTDOWN_CHANNEL_ID`, usually a locked voice channel at the top
 * of the server), such as "🌪️ Storm in 2d 4h" or "🌪️ Storm now, wipe in 6h", so everyone sees the next Coriolis storm in the channel list. Discord
 * lets a bot rename a channel only twice every 10 minutes, so the name is checked every 10 minutes and only changed
 * when the text is different. The name follows the server's language (Server Settings → Community → Server Primary
 * Language).
 */
const REFRESH_MS = 10 * 60_000;
const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
const logger = createLogger("CORIOLIS STORM");

function readStormCountdownChannelId(env: NodeJS.ProcessEnv = process.env): string | null {
  const channelId = env.STORM_COUNTDOWN_CHANNEL_ID?.trim();
  if (!channelId) return null;
  if (!/^\d{17,20}$/.test(channelId)) throw new Error("STORM_COUNTDOWN_CHANNEL_ID must be a valid Discord channel ID.");
  return channelId;
}

/** A short duration for a channel name: "2d 4h", "5h", "40m". Rounded up to 10 minutes, so it never runs ahead. */
function shortDuration(ms: number): string {
  const total = Math.max(10 * MINUTE, Math.ceil(ms / (10 * MINUTE)) * 10 * MINUTE);
  if (total >= DAY) {
    const days = Math.floor(total / DAY);
    const hours = Math.floor((total % DAY) / HOUR);
    return hours ? `${days}d ${hours}h` : `${days}d`;
  }
  if (total >= HOUR) return `${Math.ceil(total / HOUR)}h`;
  return `${Math.round(total / MINUTE)}m`;
}

/**
 * The channel name for the storm at `now`, in `language`: "Storm in 2d 4h" until the build-up starts, "Storm now,
 * wipe in 6h" until the Deep Desert is wiped, then "Deep Desert reset" for a few hours. Under Discord's 100-character limit.
 */
function stormCountdownName(timeline: StormTimeline, now: number, language: BotLanguage = "en"): string {
  const stage = stormStage(timeline, now);
  if (stage === "postStorm") return `🌪️ ${translate(language, "Deep Desert reset")}`.slice(0, 100);
  if (now < timeline.buildUpAt) return `🌪️ ${translate(language, `Storm in ${shortDuration(timeline.buildUpAt - now)}`)}`.slice(0, 100);
  if (now < timeline.wipeAt) return `🌪️ ${translate(language, `Storm now, wipe in ${shortDuration(timeline.wipeAt - now)}`)}`.slice(0, 100);
  return `🌪️ ${translate(language, "Storm: waiting for schedule")}`.slice(0, 100);
}

function createStormCountdown(client: Client, channelId: string): (now?: number) => Promise<void> {
  let busy = false;
  return async (now = Date.now()): Promise<void> => {
    if (busy || !client.user || !isPrimaryShard()) return;
    busy = true;
    try {
      const channel = await client.channels.fetch(channelId);
      if (!channel || channel.isDMBased() || !("setName" in channel)) throw new Error(`Storm countdown channel ${channelId} can't be renamed.`);
      const name = stormCountdownName(await loadStormTimeline(client, now), now, resolveLanguage(channel.guild.preferredLocale));
      if (channel.name !== name) await channel.setName(name, "Coriolis storm countdown");
    } finally {
      busy = false;
    }
  };
}

function startStormCountdown(client: Client): NodeJS.Timeout | undefined {
  let channelId: string | null;
  try {
    channelId = readStormCountdownChannelId();
  } catch (error: unknown) {
    logger.warn(`The storm countdown channel is off: ${error instanceof Error ? error.message : String(error)}`);
    return;
  }
  if (!channelId || !isPrimaryShard()) return;
  const update = createStormCountdown(client, channelId);
  const tick = (): void => { void update().catch((error: unknown) => logger.warn("Unable to update the storm countdown channel; will retry.", error)); };
  tick();
  const timer = setInterval(tick, REFRESH_MS);
  timer.unref?.();
  return timer;
}

export { createStormCountdown, readStormCountdownChannelId, shortDuration, startStormCountdown, stormCountdownName };
