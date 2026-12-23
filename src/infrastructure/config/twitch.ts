/** Which Twitch channels to announce, and where (#193). */
interface TwitchConfig {
  clientId: string;
  clientSecret: string;
  channelId: string;
  /** Empty announces every stream in the game's category. */
  logins: string[];
}

/**
 * On only when `TWITCH_ANNOUNCE_CHANNEL_ID` and both Twitch credentials are set; an empty or `off` channel leaves it off.
 * `TWITCH_CHANNELS` is a comma-separated list of channel names or links; empty or `all` means every Dune: Awakening stream.
 */
function loadTwitchConfig(env: NodeJS.ProcessEnv): TwitchConfig | undefined {
  const channelId = env.TWITCH_ANNOUNCE_CHANNEL_ID?.trim();
  if (!channelId || channelId.toLowerCase() === "off") return undefined;
  if (!/^\d{17,20}$/.test(channelId)) throw new Error("TWITCH_ANNOUNCE_CHANNEL_ID must be a valid Discord channel ID or off.");
  const clientId = env.TWITCH_CLIENT_ID?.trim();
  const clientSecret = env.TWITCH_CLIENT_SECRET?.trim();
  if (!clientId || !clientSecret) throw new Error("TWITCH_ANNOUNCE_CHANNEL_ID needs TWITCH_CLIENT_ID and TWITCH_CLIENT_SECRET.");
  const listed = env.TWITCH_CHANNELS?.trim() ?? "";
  const logins = [...new Set((listed.toLowerCase() === "all" ? "" : listed).split(",").map((entry) => entry.trim().replace(/^https?:\/\/(www\.)?twitch\.tv\//i, "").replace(/\/$/, "").toLowerCase()).filter(Boolean))];
  if (logins.length > 100 || logins.some((login) => !/^\w{1,25}$/.test(login))) {
    throw new Error("TWITCH_CHANNELS must be all, empty, or up to 100 Twitch channel names separated by commas.");
  }
  return { clientId, clientSecret, channelId, logins };
}

export { loadTwitchConfig };
export type { TwitchConfig };
