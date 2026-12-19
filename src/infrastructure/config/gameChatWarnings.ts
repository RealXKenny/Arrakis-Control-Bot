/** Kinds of game chat warning (#92); each can be turned off on its own with `GAME_CHAT_WARNINGS`. */
export type GameChatWarningKind = "storm" | "wipe" | "reboot";

export const GAME_CHAT_WARNING_KINDS: readonly GameChatWarningKind[] = ["storm", "wipe", "reboot"];

/**
 * `GAME_CHAT_WARNINGS`: unset or empty means every kind; `off` (or `none`) means none; otherwise a comma-separated list
 * of `storm`, `wipe` and `reboot`. Warnings also need the chat bridge (`RABBITMQ_URL`) and the matching Discord alert
 * (`STORM_ALERT_ROLE_ID`, `REBOOT_ALERT_ROLE_ID`), whose times they follow.
 *
 * @throws When the list names an unknown kind.
 */
export function readGameChatWarningKinds(env: NodeJS.ProcessEnv = process.env): Set<GameChatWarningKind> {
  const raw = env.GAME_CHAT_WARNINGS?.trim().toLowerCase();
  if (!raw) return new Set(GAME_CHAT_WARNING_KINDS);
  if (["off", "none", "false", "0"].includes(raw)) return new Set();
  const kinds = raw.split(",").map((value) => value.trim()).filter(Boolean);
  const unknown = kinds.filter((kind) => !GAME_CHAT_WARNING_KINDS.includes(kind as GameChatWarningKind));
  if (unknown.length) throw new Error(`GAME_CHAT_WARNINGS must be off or a comma-separated list of ${GAME_CHAT_WARNING_KINDS.join(", ")} (unknown: ${unknown.join(", ")}).`);
  return new Set(kinds as GameChatWarningKind[]);
}

