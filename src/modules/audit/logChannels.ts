/** Each kind of staff log can have its own channel; unset ones keep using the two original log channels. */
const LOG_CHANNEL_ENV = Object.freeze({
  moderation: "MOD_LOG_CHANNEL_ID",
  bot: "BOT_LOG_CHANNEL_ID",
  memberJoin: "MEMBER_JOIN_LOG_CHANNEL_ID",
  memberLeave: "MEMBER_LEAVE_LOG_CHANNEL_ID",
  map: "MAP_LOG_CHANNEL_ID",
  message: "MESSAGE_LOG_CHANNEL_ID",
  voice: "VOICE_LOG_CHANNEL_ID",
  automod: "AUTOMOD_LOG_CHANNEL_ID",
  system: "SYSTEM_LOG_CHANNEL_ID",
});

type LogCategory = keyof typeof LOG_CHANNEL_ENV;
type LogChannels = Partial<Record<LogCategory, string>>;

function loadLogChannels(env: NodeJS.ProcessEnv = process.env): LogChannels {
  const channels: LogChannels = {};
  for (const [category, key] of Object.entries(LOG_CHANNEL_ENV) as [LogCategory, string][]) {
    const value = env[key]?.trim();
    if (value) channels[category] = value;
  }
  return channels;
}

export { LOG_CHANNEL_ENV, loadLogChannels };
export type { LogCategory, LogChannels };
