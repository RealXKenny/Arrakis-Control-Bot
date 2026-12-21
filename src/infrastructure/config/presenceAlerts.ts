/**
 * Offline alerts (`PRESENCE_ALERT_USER_IDS`, `PRESENCE_ALERT_DM_USER_IDS`, `PRESENCE_ALERT_OFFLINE_MINUTES`,
 * `PRESENCE_ALERT_BACK_ONLINE`): the bot
 * DMs someone when a watched Discord account goes offline, and again when it is back. Needs `DISCORD_PRESENCE_INTENT=true`.
 */
interface PresenceAlertConfig {
  /** Discord accounts to watch. */
  watchedUserIds: readonly string[];
  /** Who gets the DM; empty means each watched account is told about itself. */
  recipientUserIds: readonly string[];
  /** How long an account must stay offline before the DM goes out, so short drops send nothing. */
  offlineMinutes: number;
  /** Also DM when the account is back online, after an offline DM went out for that stretch (`PRESENCE_ALERT_BACK_ONLINE`). */
  backOnline: boolean;
}

const USER_ID = /^\d{17,20}$/;

function userIds(name: string, value: string | undefined): readonly string[] {
  const ids = (value ?? "").split(",").map((id) => id.trim()).filter(Boolean);
  for (const id of ids) {
    if (!USER_ID.test(id)) throw new Error(`${name} must be a comma-separated list of Discord user IDs.`);
  }
  return Object.freeze([...new Set(ids)]);
}

function minutes(value: string | undefined): number {
  const text = value?.trim() ?? "";
  if (!text) return 2;
  if (!/^\d+$/.test(text) || Number(text) > 60) throw new Error("PRESENCE_ALERT_OFFLINE_MINUTES must be a whole number from 0 to 60.");
  return Number(text);
}

function toggle(value: string | undefined): boolean {
  const text = value?.trim().toLowerCase() ?? "";
  if (!text) return true;
  if (["true", "1", "yes", "on"].includes(text)) return true;
  if (["false", "0", "no", "off"].includes(text)) return false;
  throw new Error("PRESENCE_ALERT_BACK_ONLINE must be true or false.");
}

/** Off (undefined) unless at least one account is watched. */
function loadPresenceAlertConfig(env: NodeJS.ProcessEnv): PresenceAlertConfig | undefined {
  const watchedUserIds = userIds("PRESENCE_ALERT_USER_IDS", env.PRESENCE_ALERT_USER_IDS);
  const recipientUserIds = userIds("PRESENCE_ALERT_DM_USER_IDS", env.PRESENCE_ALERT_DM_USER_IDS);
  const offlineMinutes = minutes(env.PRESENCE_ALERT_OFFLINE_MINUTES);
  const backOnline = toggle(env.PRESENCE_ALERT_BACK_ONLINE);
  if (watchedUserIds.length === 0) return undefined;
  return Object.freeze({ watchedUserIds, recipientUserIds, offlineMinutes, backOnline });
}

export { loadPresenceAlertConfig };
export type { PresenceAlertConfig };
