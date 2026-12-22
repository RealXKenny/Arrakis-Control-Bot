/** Which Twitch channels to announce, and where (#193). */
interface TwitchConfig {
  clientId: string;
  clientSecret: string;
  channelId: string;
  logins: string[];
}

/**
 * On only when `TWITCH_ANNOUNCE_CHANNEL_ID`, `TWITCH_CHANNELS` and both Twitch credentials are set; an empty or `off`
 * channel leaves it off. `TWITCH_CHANNELS` is a comma-separated list of channel names or links.
 */
function loadTwitchConfig(env: NodeJS.ProcessEnv): TwitchConfig | undefined {
  const channelId = env.TWITCH_ANNOUNCE_CHANNEL_ID?.trim();
  if (!channelId || channelId.toLowerCase() === "off") return undefined;
  if (!/^\d{17,20}$/.test(channelId)) throw new Error("TWITCH_ANNOUNCE_CHANNEL_ID must be a valid Discord channel ID or off.");
  const clientId = env.TWITCH_CLIENT_ID?.trim();
  const clientSecret = env.TWITCH_CLIENT_SECRET?.trim();
  if (!clientId || !clientSecret) throw new Error("TWITCH_ANNOUNCE_CHANNEL_ID needs TWITCH_CLIENT_ID and TWITCH_CLIENT_SECRET.");
  const logins = [...new Set((env.TWITCH_CHANNELS ?? "").split(",").map((entry) => entry.trim().replace(/^https?:\/\/(www\.)?twitch\.tv\//i, "").replace(/\/$/, "").toLowerCase()).filter(Boolean))];
  if (!logins.length || logins.length > 100 || logins.some((login) => !/^\w{1,25}$/.test(login))) {
    throw new Error("TWITCH_CHANNELS must list 1 to 100 Twitch channel names, separated by commas.");
  }
  return { clientId, clientSecret, channelId, logins };
}

export { loadTwitchConfig };
export type { TwitchConfig };
