/**
 * New account review (#80). Discord accounts younger than `NEW_ACCOUNT_MIN_AGE_DAYS` are held when they join: they get
 * the limited role `NEW_ACCOUNT_HOLD_ROLE_ID` (when set) instead of the verified role, a DM explains the wait, and a card
 * with Approve and Kick buttons is posted in `NEW_ACCOUNT_REVIEW_CHANNEL_ID` for staff.
 */
interface NewAccountReviewConfig {
  /** Accounts created less than this many days before they join are held (1-365). */
  minAgeDays: number;
  /** Staff channel for the review cards. */
  reviewChannelId: string;
  /** Limited role held members get while they wait; removed when staff approve them. */
  holdRoleId: string | undefined;
  /** DM held members why they are waiting. */
  dmMember: boolean;
}

const SNOWFLAKE = /^\d{17,20}$/;
const MAX_DAYS = 365;

function flag(env: NodeJS.ProcessEnv, name: string, fallback: boolean): boolean {
  const value = env[name]?.trim().toLowerCase();
  if (!value) return fallback;
  if (["true", "1", "yes", "on"].includes(value)) return true;
  if (["false", "0", "no", "off"].includes(value)) return false;
  throw new Error(`${name} must be true or false.`);
}

/**
 * Reads the new account review settings. Returns undefined when `NEW_ACCOUNT_MIN_AGE_DAYS` is empty or 0 (the default:
 * nobody is held). Throws on a setting that would hold members with no way in: a hold needs a review channel for the
 * buttons, and either a limited role or the verified role (`VERIFIED_MEMBER_ROLE_ID`) to withhold, or holding would
 * change nothing about what the member can see.
 */
function loadNewAccountReviewConfig(env: NodeJS.ProcessEnv = process.env): NewAccountReviewConfig | undefined {
  const daysText = env.NEW_ACCOUNT_MIN_AGE_DAYS?.trim();
  if (!daysText || daysText === "0") return undefined;
  const minAgeDays = Number(daysText);
  if (!Number.isInteger(minAgeDays) || minAgeDays < 1 || minAgeDays > MAX_DAYS) throw new Error(`NEW_ACCOUNT_MIN_AGE_DAYS must be a whole number from 0 (off) to ${MAX_DAYS}.`);
  const reviewChannelId = env.NEW_ACCOUNT_REVIEW_CHANNEL_ID?.trim();
  if (!reviewChannelId || !SNOWFLAKE.test(reviewChannelId)) throw new Error("NEW_ACCOUNT_REVIEW_CHANNEL_ID must be a channel ID when NEW_ACCOUNT_MIN_AGE_DAYS is set.");
  const holdRoleId = env.NEW_ACCOUNT_HOLD_ROLE_ID?.trim() || undefined;
  if (holdRoleId && !SNOWFLAKE.test(holdRoleId)) throw new Error("NEW_ACCOUNT_HOLD_ROLE_ID must be a role ID.");
  const verifiedRoleId = env.VERIFIED_MEMBER_ROLE_ID?.trim();
  if (!holdRoleId && !(verifiedRoleId && SNOWFLAKE.test(verifiedRoleId))) {
    throw new Error("New account review needs NEW_ACCOUNT_HOLD_ROLE_ID or VERIFIED_MEMBER_ROLE_ID, so held members have limited access until staff approve them.");
  }
  if (holdRoleId && holdRoleId === verifiedRoleId) throw new Error("NEW_ACCOUNT_HOLD_ROLE_ID must not be the verified role.");
  return Object.freeze({ minAgeDays, reviewChannelId, holdRoleId, dmMember: flag(env, "NEW_ACCOUNT_DM", true) });
}

export { loadNewAccountReviewConfig, type NewAccountReviewConfig };
