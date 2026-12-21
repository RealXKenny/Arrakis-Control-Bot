/**
 * Player linking settings. `LINKED_PLAYER_ROLE_ID` is the Discord role given to a member once the Console
 * confirms their verification code; without it, linking still works and only the nickname is updated.
 */
interface PlayerLinkingConfig {
  linkedRoleId: string | null;
}

/** Throws when `LINKED_PLAYER_ROLE_ID` is set but is not a Discord role ID. */
function readPlayerLinkingConfig(env: NodeJS.ProcessEnv = process.env): Readonly<PlayerLinkingConfig> {
  const linkedRoleId = env.LINKED_PLAYER_ROLE_ID?.trim() || null;
  if (linkedRoleId && !/^\d{17,20}$/.test(linkedRoleId)) throw new Error("LINKED_PLAYER_ROLE_ID must be a valid Discord role ID.");
  return Object.freeze({ linkedRoleId });
}

export { readPlayerLinkingConfig };
export type { PlayerLinkingConfig };
