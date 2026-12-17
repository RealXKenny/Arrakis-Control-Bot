/**
 * Guild chat channels (#81): one private Discord channel per in-game guild, relayed both ways with that guild's chat
 * (`GUILD_CHAT_CHANNELS`, off by default). Access comes from the guild roles (#70), so it needs `GUILD_ROLES=on`.
 * See `modules/chat/guild-channels/`.
 */
import { DEFAULT_GUILD_ROLE_EMOJI, nameSetting } from "./guildRoles.js";

type GuildChatChannelsMode = "off" | "on" | "remove";

interface GuildChatChannelsConfig {
  /** on: keep one channel per guild role and relay; remove: delete every channel the feature made, then stop; off: never run. */
  mode: GuildChatChannelsMode;
  /** A category staff made for the channels; without it the bot makes its own (`categoryName`). */
  categoryId: string | undefined;
  /**
   * Name of the category the bot creates when `categoryId` is empty, in the server's category style
   * (`༺・🛡️ GUILDS・༻`, like `༺・🌵 THE SIETCH・༻`). Null keeps the old behaviour: channels outside any category.
   */
  categoryName: string | null;
  /** Emoji in front of each channel's name (`🛡️・sand-walkers`), the same as the guild roles'; null for `guild-<name>`. */
  emoji: string | null;
}

const DEFAULT_CATEGORY_NAME = "༺・🛡️ GUILDS・༻";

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
  return Object.freeze({
    mode,
    categoryId,
    categoryName: nameSetting("GUILD_CHAT_CATEGORY_NAME", env.GUILD_CHAT_CATEGORY_NAME, DEFAULT_CATEGORY_NAME),
    emoji: nameSetting("GUILD_ROLES_EMOJI", env.GUILD_ROLES_EMOJI, DEFAULT_GUILD_ROLE_EMOJI, 10),
  });
}

export { loadGuildChatChannelsConfig, type GuildChatChannelsConfig, type GuildChatChannelsMode };
