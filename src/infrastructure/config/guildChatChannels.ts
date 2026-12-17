/**
 * Guild chat channels (#81): one private Discord channel per in-game guild, relayed both ways with that guild's chat
 * (`GUILD_CHAT_CHANNELS`, off by default). Access comes from the guild roles (#70), so it needs `GUILD_ROLES=on`.
 * See `modules/chat/guild-channels/`.
 */
type GuildChatChannelsMode = "off" | "on" | "remove";

interface GuildChatChannelsConfig {
  /** on: keep one channel per guild role and relay; remove: delete every channel the feature made, then stop; off: never run. */
  mode: GuildChatChannelsMode;
  /** Category for the channels; without it they are created at the top of the channel list. */
  categoryId: string | undefined;
}

const SNOWFLAKE = /^\d{17,20}$/;
const clean = (value: string | undefined): string => value?.trim() ?? "";
const truthy = (value: string): boolean => ["true", "1", "yes", "on"].includes(value);

function loadGuildChatChannelsConfig(env: NodeJS.ProcessEnv = process.env): GuildChatChannelsConfig {
  const modeText = clean(env.GUILD_CHAT_CHANNELS).toLowerCase();
  let mode: GuildChatChannelsMode = "off";
  if (truthy(modeText)) mode = "on";
  else if (modeText === "remove") mode = "remove";
  else if (modeText && !["false", "0", "no", "off"].includes(modeText)) throw new Error("GUILD_CHAT_CHANNELS must be on, off or remove.");
  if (mode === "on" && !truthy(clean(env.GUILD_ROLES).toLowerCase())) {
    throw new Error("GUILD_CHAT_CHANNELS=on needs GUILD_ROLES=on: only members with a guild's role can see its chat channel.");
  }
  const categoryId = clean(env.GUILD_CHAT_CATEGORY_ID) || undefined;
  if (categoryId && !SNOWFLAKE.test(categoryId)) throw new Error("GUILD_CHAT_CATEGORY_ID must be a category ID, or empty.");
  return Object.freeze({ mode, categoryId });
}

export { loadGuildChatChannelsConfig, type GuildChatChannelsConfig, type GuildChatChannelsMode };
