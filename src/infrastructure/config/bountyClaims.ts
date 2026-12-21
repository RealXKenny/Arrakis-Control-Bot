/** Where the public "bounty claimed" posts go (#73). */
interface BountyClaimsConfig {
  channelId: string;
}

/**
 * `BOUNTY_CLAIMS_CHANNEL_ID`: a channel ID turns the posts on; empty or `off` leaves them off. The posts read the
 * dashboard's bounty feed, so they also need `DASHBOARD_URL`, `DASHBOARD_API_TOKEN` and `DATABASE_URL` (each bounty
 * is claimed in `bot_dashboard_notices` before it is posted).
 */
function loadBountyClaimsConfig(env: NodeJS.ProcessEnv): BountyClaimsConfig | undefined {
  const channelId = env.BOUNTY_CLAIMS_CHANNEL_ID?.trim();
  if (!channelId || channelId.toLowerCase() === "off") return undefined;
  if (!/^\d{17,20}$/.test(channelId)) throw new Error("BOUNTY_CLAIMS_CHANNEL_ID must be a valid Discord channel ID or off.");
  return { channelId };
}

export { loadBountyClaimsConfig };
export type { BountyClaimsConfig };
