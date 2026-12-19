/**
 * Ban appeals (#54). Members banned with `/moderation ban` get a DM with an **Appeal** button before the ban; their
 * appeal is posted for staff in `BAN_APPEAL_CHANNEL_ID` with the ban reason and history, and staff accept (unban) or
 * decline it there. Off while the channel is empty.
 */
interface BanAppealConfig {
  /** Staff channel the appeal cards are posted in, each with a thread for discussion. */
  channelId: string;
  /** Days a declined member waits before they can appeal the same ban again; 0 means a declined appeal is final. */
  cooldownDays: number;
}

const SNOWFLAKE = /^\d{17,20}$/;
const MAX_COOLDOWN_DAYS = 365;

/** Reads the ban appeal settings; undefined when `BAN_APPEAL_CHANNEL_ID` is empty. Throws on a malformed value. */
function loadBanAppealConfig(env: NodeJS.ProcessEnv = process.env): BanAppealConfig | undefined {
  const channelId = env.BAN_APPEAL_CHANNEL_ID?.trim();
  if (!channelId) return undefined;
  if (!SNOWFLAKE.test(channelId)) throw new Error("BAN_APPEAL_CHANNEL_ID must be a channel ID.");
  const daysText = env.BAN_APPEAL_COOLDOWN_DAYS?.trim() || "30";
  const cooldownDays = Number(daysText);
  if (!Number.isInteger(cooldownDays) || cooldownDays < 0 || cooldownDays > MAX_COOLDOWN_DAYS) {
    throw new Error(`BAN_APPEAL_COOLDOWN_DAYS must be a whole number from 0 (a declined appeal is final) to ${MAX_COOLDOWN_DAYS}.`);
  }
  return Object.freeze({ channelId, cooldownDays });
}

export { loadBanAppealConfig, type BanAppealConfig };
