/** Where the live bounty board message is kept. */
interface BountyBoardConfig {
  channelId: string;
}

/** `BOUNTY_BOARD_CHANNEL_ID`: a channel ID turns the board on; empty or `off` leaves it off. */
function loadBountyBoardConfig(env: NodeJS.ProcessEnv): BountyBoardConfig | undefined {
  const channelId = env.BOUNTY_BOARD_CHANNEL_ID?.trim();
  if (!channelId || channelId.toLowerCase() === "off") return undefined;
  if (!/^\d{17,20}$/.test(channelId)) throw new Error("BOUNTY_BOARD_CHANNEL_ID must be a valid Discord channel ID or off.");
  return { channelId };
}

export { loadBountyBoardConfig };
export type { BountyBoardConfig };
