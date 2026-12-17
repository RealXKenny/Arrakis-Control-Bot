/**
 * Ticket categories and answer timers (#77).
 *
 * Each ticket category can have its own staff role: `TICKET_<CATEGORY>_ROLE_ID`, else `TICKET_STAFF_ROLE_ID` for every
 * category. That role can see the ticket and is pinged once when it opens (or, while the AI ticket helper answers
 * first, when the helper hands over). With no role set for a category nothing is pinged, as before.
 *
 * `TICKET_WAIT_ALERT_MINUTES` flags a ticket in `TICKET_WAIT_ALERT_CHANNEL_ID` once it has waited that long without a
 * staff reply or claim.
 */
interface TicketRoutingConfig {
  /** Role per category value (such as `technical-support`). */
  categoryRoles: Readonly<Record<string, string>>;
  /** Role for categories without their own. */
  defaultRoleId: string | undefined;
  /** Null when wait alerts are off. */
  waitAlert: { minutes: number; channelId: string } | null;
}

/** Category values and the env key part for each; keep in step with `TICKET_CATEGORIES`. */
const CATEGORY_ROLE_KEYS: Readonly<Record<string, string>> = Object.freeze({
  "account-linking": "TICKET_ACCOUNT_LINKING_ROLE_ID",
  "technical-support": "TICKET_TECHNICAL_SUPPORT_ROLE_ID",
  "player-report": "TICKET_PLAYER_REPORT_ROLE_ID",
  "guild-community": "TICKET_GUILD_COMMUNITY_ROLE_ID",
  "gameplay-server": "TICKET_GAMEPLAY_SERVER_ROLE_ID",
  "general-other": "TICKET_GENERAL_OTHER_ROLE_ID",
});

const SNOWFLAKE = /^\d{17,20}$/;
const MIN_WAIT_MINUTES = 5;
/** One week. */
const MAX_WAIT_MINUTES = 10_080;

function optionalId(env: NodeJS.ProcessEnv, key: string, kind: string): string | undefined {
  const value = env[key]?.trim();
  if (!value) return undefined;
  if (!SNOWFLAKE.test(value)) throw new Error(`${key} must be a ${kind} ID, or empty.`);
  return value;
}

function loadTicketRoutingConfig(env: NodeJS.ProcessEnv = process.env): TicketRoutingConfig {
  const categoryRoles: Record<string, string> = {};
  for (const [category, key] of Object.entries(CATEGORY_ROLE_KEYS)) {
    const roleId = optionalId(env, key, "role");
    if (roleId) categoryRoles[category] = roleId;
  }
  const minutesText = env.TICKET_WAIT_ALERT_MINUTES?.trim();
  let waitAlert: TicketRoutingConfig["waitAlert"] = null;
  if (minutesText && minutesText !== "0" && minutesText.toLowerCase() !== "off") {
    const minutes = Number(minutesText);
    if (!Number.isInteger(minutes) || minutes < MIN_WAIT_MINUTES || minutes > MAX_WAIT_MINUTES) {
      throw new Error(`TICKET_WAIT_ALERT_MINUTES must be a whole number of minutes from ${MIN_WAIT_MINUTES} to ${MAX_WAIT_MINUTES}, or empty to turn wait alerts off.`);
    }
    const channelId = optionalId(env, "TICKET_WAIT_ALERT_CHANNEL_ID", "channel");
    if (!channelId) throw new Error("TICKET_WAIT_ALERT_CHANNEL_ID must be set when TICKET_WAIT_ALERT_MINUTES is on.");
    waitAlert = { minutes, channelId };
  }
  return Object.freeze({ categoryRoles: Object.freeze(categoryRoles), defaultRoleId: optionalId(env, "TICKET_STAFF_ROLE_ID", "role"), waitAlert: waitAlert && Object.freeze(waitAlert) });
}

/** The staff role for a category value, if one is set. */
function ticketCategoryRole(config: TicketRoutingConfig | undefined, categoryValue: string): string | undefined {
  return config ? config.categoryRoles[categoryValue] ?? config.defaultRoleId : undefined;
}

export { CATEGORY_ROLE_KEYS, loadTicketRoutingConfig, ticketCategoryRole, type TicketRoutingConfig };
