/**
 * Event voice channels (#52): a voice channel for each community event, opened shortly before it starts and removed
 * once the event is over and the channel has been empty for a while (`EVENT_VOICE_CHANNELS`, off by default).
 * See `modules/community/events/EventVoiceChannelService.ts`.
 */
interface EventVoiceChannelsConfig {
  /** Category the channels are created in (they take its permissions); without it they go at the top of the list. */
  categoryId: string | undefined;
}

const SNOWFLAKE = /^\d{17,20}$/;
const clean = (value: string | undefined): string => value?.trim().toLowerCase() ?? "";

/** Reads the settings; undefined while `EVENT_VOICE_CHANNELS` is off. Throws on a malformed value. */
function loadEventVoiceChannelsConfig(env: NodeJS.ProcessEnv = process.env): EventVoiceChannelsConfig | undefined {
  const mode = clean(env.EVENT_VOICE_CHANNELS);
  if (!mode || ["off", "false", "0", "no"].includes(mode)) return undefined;
  if (!["on", "true", "1", "yes"].includes(mode)) throw new Error("EVENT_VOICE_CHANNELS must be on or off.");
  const categoryId = env.EVENT_VOICE_CATEGORY_ID?.trim() || undefined;
  if (categoryId && !SNOWFLAKE.test(categoryId)) throw new Error("EVENT_VOICE_CATEGORY_ID must be a category ID, or empty.");
  return Object.freeze({ categoryId });
}

export { loadEventVoiceChannelsConfig, type EventVoiceChannelsConfig };
