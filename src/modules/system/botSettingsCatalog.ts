/**
 * Channel, category and role settings staff may change from the portal's Bot page. Each key is read from the
 * environment at start; a saved portal override replaces the value the next time the bot starts. Keep in step with
 * `.env.example` (a test checks every `*_CHANNEL_ID`, `*_ROLE_ID` and `*_CATEGORY_ID` there is listed here or in
 * `ENV_ONLY_SETTINGS`).
 *
 * A list setting (`channels`, keys ending in `_CHANNEL_IDS`) needs dashboard 2.1.1 or newer: older dashboards refuse
 * the whole server directory when it holds one, so `GuildDirectoryReporter` sends it again without list settings.
 */
/** `channels` is a comma-separated list of channel ids (#57), such as the chatbot's channels. */
export type BotSettingKind = "channel" | "role" | "category" | "channels";

export interface BotSettingDefinition {
  key: string;
  kind: BotSettingKind;
  group: string;
  label: string;
}

export const BOT_SETTINGS: readonly BotSettingDefinition[] = Object.freeze([
  { key: "LINK_PANEL_CHANNEL_ID", kind: "channel", group: "Panels", label: "Link panel channel" },
  { key: "BLUEPRINT_PANEL_CHANNEL_ID", kind: "channel", group: "Panels", label: "Blueprint panel channel" },
  { key: "BASE_IMPORT_PANEL_CHANNEL_ID", kind: "channel", group: "Panels", label: "Base import panel channel" },
  { key: "ROLE_PANEL_CHANNEL_ID", kind: "channel", group: "Panels", label: "Role panel channel" },
  { key: "VERIFY_CHANNEL_ID", kind: "channel", group: "Panels", label: "Old verify panel channel" },
  { key: "RULES_CHANNEL_ID", kind: "channel", group: "Panels", label: "Rules channel" },
  { key: "SERVER_INFO_CHANNEL_ID", kind: "channel", group: "Panels", label: "Server info channel" },
  { key: "FAQ_PANEL_CHANNEL_ID", kind: "channel", group: "Panels", label: "FAQ panel channel" },
  { key: "WELCOME_PANEL_CHANNEL_ID", kind: "channel", group: "Panels", label: "Welcome panel channel" },
  { key: "SERVER_SETTINGS_CHANNEL_ID", kind: "channel", group: "Panels", label: "Server settings channel" },
  { key: "TRADE_RATES_CHANNEL_ID", kind: "channel", group: "Panels", label: "Trade rates channel" },
  { key: "DONATION_PANEL_CHANNEL_ID", kind: "channel", group: "Panels", label: "Donation panel channel" },
  { key: "TICKET_PANEL_CHANNEL_ID", kind: "channel", group: "Panels", label: "Ticket panel channel" },
  { key: "STAFF_APPLICATION_PANEL_CHANNEL_ID", kind: "channel", group: "Panels", label: "Staff application panel channel" },
  { key: "VOICE_PANEL_CHANNEL_ID", kind: "channel", group: "Panels", label: "Voice panel channel" },
  { key: "ANNOUNCEMENT_CHANNEL_ID", kind: "channel", group: "Announcements and alerts", label: "Changelog channel" },
  { key: "DONATION_ANNOUNCE_CHANNEL_ID", kind: "channel", group: "Announcements and alerts", label: "Donation thank-you channel" },
  { key: "BOUNTY_BOARD_CHANNEL_ID", kind: "channel", group: "Announcements and alerts", label: "Bounty board channel" },
  { key: "BOUNTY_CLAIMS_CHANNEL_ID", kind: "channel", group: "Announcements and alerts", label: "Bounty claimed channel" },
  { key: "MARKET_REPORT_CHANNEL_ID", kind: "channel", group: "Announcements and alerts", label: "Daily market report channel" },
  { key: "GUILD_WARS_REPORT_CHANNEL_ID", kind: "channel", group: "Announcements and alerts", label: "Weekly guild wars report channel" },
  { key: "AUTOMOD_SUMMARY_CHANNEL_ID", kind: "channel", group: "Announcements and alerts", label: "Weekly AutoMod summary channel" },
  { key: "NEW_YEAR_CHANNEL_ID", kind: "channel", group: "Announcements and alerts", label: "New Year countdown channel" },
  { key: "PVP_FEED_CHANNEL_ID", kind: "channel", group: "Announcements and alerts", label: "PvP kill feed channel" },
  { key: "TWITCH_ANNOUNCE_CHANNEL_ID", kind: "channel", group: "Announcements and alerts", label: "Twitch live channel" },
  { key: "DUNE_UPDATES_CHANNEL_ID", kind: "channel", group: "Announcements and alerts", label: "Dune updates channel" },
  { key: "LEVEL_ANNOUNCEMENT_CHANNEL_ID", kind: "channel", group: "Announcements and alerts", label: "Level announcement channel" },
  { key: "DAILY_TIP_CHANNEL_ID", kind: "channel", group: "Announcements and alerts", label: "Daily game tip channel" },
  { key: "EVENT_CHECK_IN_CHANNEL_ID", kind: "channel", group: "Announcements and alerts", label: "Event check-in channel" },
  { key: "EVENT_RESULTS_CHANNEL_ID", kind: "channel", group: "Announcements and alerts", label: "Event results channel" },
  { key: "STORM_CHANNEL_ID", kind: "channel", group: "Announcements and alerts", label: "Storm channel" },
  { key: "STORM_COUNTDOWN_CHANNEL_ID", kind: "channel", group: "Announcements and alerts", label: "Storm countdown channel" },
  { key: "STORM_ALERT_ROLE_ID", kind: "role", group: "Announcements and alerts", label: "Storm alert role" },
  { key: "REBOOT_ALERT_CHANNEL_ID", kind: "channel", group: "Announcements and alerts", label: "Reboot alert channel" },
  { key: "REBOOT_ALERT_ROLE_ID", kind: "role", group: "Announcements and alerts", label: "Reboot alert role" },
  { key: "SPICE_ALERT_CHANNEL_ID", kind: "channel", group: "Announcements and alerts", label: "Spice alert channel" },
  { key: "SPICE_ALERT_ROLE_ID", kind: "role", group: "Announcements and alerts", label: "Spice alert role" },
  { key: "HEALTH_ALERT_CHANNEL_ID", kind: "channel", group: "Announcements and alerts", label: "Health alert channel" },
  { key: "HEALTH_ALERT_ROLE_ID", kind: "role", group: "Announcements and alerts", label: "Health alert role" },
  { key: "WEEKLY_RECAP_CHANNEL_ID", kind: "channel", group: "Announcements and alerts", label: "Weekly recap channel" },
  { key: "WEEKLY_RECAP_ROLE_ID", kind: "role", group: "Announcements and alerts", label: "Weekly recap role" },
  { key: "MONTHLY_RECAP_CHANNEL_ID", kind: "channel", group: "Announcements and alerts", label: "Monthly recap channel" },
  { key: "LEADERBOARD_SOLARIS_CHANNEL_ID", kind: "channel", group: "Leaderboards and live posts", label: "Solaris leaderboard channel" },
  { key: "LEADERBOARD_DUNGEONS_CHANNEL_ID", kind: "channel", group: "Leaderboards and live posts", label: "Dungeon leaderboard channel" },
  { key: "LEADERBOARD_PLAYTIME_CHANNEL_ID", kind: "channel", group: "Leaderboards and live posts", label: "Playtime leaderboard channel" },
  { key: "LEADERBOARD_PVP_CHANNEL_ID", kind: "channel", group: "Leaderboards and live posts", label: "PvP leaderboard channel" },
  { key: "LEADERBOARD_ICE_CHANNEL_ID", kind: "channel", group: "Leaderboards and live posts", label: "Ice leaderboard channel" },
  { key: "LEADERBOARD_BUILDERS_CHANNEL_ID", kind: "channel", group: "Leaderboards and live posts", label: "Builders leaderboard channel" },
  { key: "PLAYER_LIST_CHANNEL_ID", kind: "channel", group: "Leaderboards and live posts", label: "Player list channel" },
  { key: "PLAYER_COUNT_CHANNEL_ID", kind: "channel", group: "Leaderboards and live posts", label: "Player count channel" },
  { key: "STAT_COUNTERS_CATEGORY_ID", kind: "category", group: "Leaderboards and live posts", label: "Stat counters category" },
  { key: "GUIDES_CHANNEL_ID", kind: "channel", group: "Guides", label: "Guides channel" },
  { key: "GAME_TIPS_CHANNEL_ID", kind: "channel", group: "Guides", label: "Game tips channel" },
  { key: "BUILDS_CHANNEL_ID", kind: "channel", group: "Guides", label: "Builds channel" },
  { key: "CRAFTING_CHANNEL_ID", kind: "channel", group: "Guides", label: "Crafting channel" },
  { key: "RESOURCES_CHANNEL_ID", kind: "channel", group: "Guides", label: "Resources channel" },
  { key: "HOW_TO_CHANNEL_ID", kind: "channel", group: "Guides", label: "How-to channel" },
  { key: "WELCOME_CHANNEL_ID", kind: "channel", group: "Members", label: "Welcome channel" },
  { key: "GOODBYE_CHANNEL_ID", kind: "channel", group: "Members", label: "Goodbye channel" },
  { key: "VERIFIED_MEMBER_ROLE_ID", kind: "role", group: "Members", label: "Verified member role" },
  { key: "NEW_ACCOUNT_HOLD_ROLE_ID", kind: "role", group: "Members", label: "New account waiting role" },
  { key: "LINKED_PLAYER_ROLE_ID", kind: "role", group: "Members", label: "Linked player role" },
  { key: "STAFF_APPLICATION_PENDING_ROLE_ID", kind: "role", group: "Members", label: "Staff applicant role" },
  { key: "KOFI_SUPPORTER_ROLE_ID", kind: "role", group: "Members", label: "Ko-fi supporter role" },
  { key: "GUILD_CHAT_CATEGORY_ID", kind: "category", group: "Members", label: "Guild chat channels category" },
  { key: "DM_FALLBACK_CHANNEL_ID", kind: "channel", group: "Members", label: "Closed DM notice channel" },
  { key: "TICKET_CATEGORY_ID", kind: "category", group: "Tickets and suggestions", label: "Ticket category" },
  { key: "TICKET_TRANSCRIPT_CHANNEL_ID", kind: "channel", group: "Tickets and suggestions", label: "Ticket transcript channel" },
  { key: "TICKET_WAIT_ALERT_CHANNEL_ID", kind: "channel", group: "Tickets and suggestions", label: "Ticket wait alert channel" },
  { key: "TICKET_STAFF_ROLE_ID", kind: "role", group: "Tickets and suggestions", label: "Ticket staff role (all types)" },
  { key: "TICKET_ACCOUNT_LINKING_ROLE_ID", kind: "role", group: "Tickets and suggestions", label: "Ticket staff role: account and linking" },
  { key: "TICKET_TECHNICAL_SUPPORT_ROLE_ID", kind: "role", group: "Tickets and suggestions", label: "Ticket staff role: technical support" },
  { key: "TICKET_PLAYER_REPORT_ROLE_ID", kind: "role", group: "Tickets and suggestions", label: "Ticket staff role: player reports" },
  { key: "TICKET_GUILD_COMMUNITY_ROLE_ID", kind: "role", group: "Tickets and suggestions", label: "Ticket staff role: guild and community" },
  { key: "TICKET_GAMEPLAY_SERVER_ROLE_ID", kind: "role", group: "Tickets and suggestions", label: "Ticket staff role: gameplay and server" },
  { key: "TICKET_GENERAL_OTHER_ROLE_ID", kind: "role", group: "Tickets and suggestions", label: "Ticket staff role: general and other" },
  { key: "SUGGESTIONS_FORUM_CHANNEL_ID", kind: "channel", group: "Tickets and suggestions", label: "Suggestions forum channel" },
  { key: "SUGGESTIONS_STAFF_CHANNEL_ID", kind: "channel", group: "Tickets and suggestions", label: "Suggestions staff channel" },
  { key: "ACTIVITY_LOG_CHANNEL_ID", kind: "channel", group: "Staff and moderation", label: "Activity log channel" },
  { key: "MEMBER_JOIN_LOG_CHANNEL_ID", kind: "channel", group: "Staff and moderation", label: "Member join log channel" },
  { key: "MEMBER_LEAVE_LOG_CHANNEL_ID", kind: "channel", group: "Staff and moderation", label: "Member leave log channel" },
  { key: "MAP_LOG_CHANNEL_ID", kind: "channel", group: "Staff and moderation", label: "Map log channel" },
  { key: "MESSAGE_LOG_CHANNEL_ID", kind: "channel", group: "Staff and moderation", label: "Message log channel" },
  { key: "VOICE_LOG_CHANNEL_ID", kind: "channel", group: "Staff and moderation", label: "Voice log channel" },
  { key: "CRASH_REPORT_CHANNEL_ID", kind: "channel", group: "Staff and moderation", label: "Crash report channel" },
  { key: "STAFF_APPLICATION_REVIEW_CHANNEL_ID", kind: "channel", group: "Staff and moderation", label: "Staff application review channel" },
  { key: "AUTOMOD_ALERT_CHANNEL_ID", kind: "channel", group: "Staff and moderation", label: "AutoMod alert channel" },
  { key: "NEW_ACCOUNT_REVIEW_CHANNEL_ID", kind: "channel", group: "Staff and moderation", label: "New account review channel" },
  { key: "HALL_OF_FAME_CHANNEL_ID", kind: "channel", group: "Staff and moderation", label: "Weekly hall of fame channel" },
  { key: "BAN_APPEAL_CHANNEL_ID", kind: "channel", group: "Staff and moderation", label: "Ban appeal channel" },
  { key: "HONEYPOT_CHANNEL_ID", kind: "channel", group: "Staff and moderation", label: "Honeypot channel" },
  { key: "HONEYPOT_LOG_CHANNEL_ID", kind: "channel", group: "Staff and moderation", label: "Honeypot log channel" },
  { key: "VOICE_JOIN_CHANNEL_ID", kind: "channel", group: "Voice and music", label: "Join-to-create voice channel" },
  { key: "VOICE_CATEGORY_ID", kind: "category", group: "Voice and music", label: "Voice room category" },
  { key: "EVENT_VOICE_CATEGORY_ID", kind: "category", group: "Voice and music", label: "Event voice channel category" },
  { key: "MUSIC_VOICE_CHANNEL_ID", kind: "channel", group: "Voice and music", label: "Music voice channel" },
  { key: "MUSIC_DJ_ROLE_ID", kind: "role", group: "Voice and music", label: "Music DJ role" },
  { key: "MUSIC_REQUEST_CHANNEL_ID", kind: "channel", group: "Voice and music", label: "Music request channel" },
  { key: "CHATBOT_CHANNEL_IDS", kind: "channels", group: "Chatbot", label: "Chatbot channels" },
]);

/**
 * Settings that stay in the environment only. Staff tier roles and the roles that grant review or staff access
 * decide who can moderate, and the bot control and audit channels hold staff-only tools and records: changing them
 * from a web page would let one administrator hand out power or hide the trail.
 */
export const ENV_ONLY_SETTINGS: readonly string[] = Object.freeze([
  "GAME_NEWS_CHANNEL_ID",
  // The bot edits its own messages there, so moving it from the portal would leave the old posts behind.
  "GUILD_ROSTER_CHANNEL_ID",
  "MENTOR_ROLE_ID",
  "OWNER_ROLE_ID",
  // Given out by /duty, so it is chosen where staff roles are.
  "DUTY_ROLE_ID",
  "HEAD_ADMINISTRATOR_ROLE_ID",
  "ADMINISTRATOR_ROLE_ID",
  "SENIOR_MODERATOR_ROLE_ID",
  "MODERATOR_ROLE_ID",
  "TRIAL_STAFF_ROLE_ID",
  "STAFF_APPLICATION_REVIEWER_ROLE_ID",
  "STAFF_APPLICATION_ACCEPTED_ROLE_ID",
  "BOT_CONTROL_CHANNEL_ID",
  "AUDIT_CHANNEL_ID",
  // These take over records from the audit channel, so they are guarded the same way.
  "MOD_LOG_CHANNEL_ID",
  "BOT_LOG_CHANNEL_ID",
  "AUTOMOD_LOG_CHANNEL_ID",
  "SYSTEM_LOG_CHANNEL_ID",
]);

const byKey = new Map(BOT_SETTINGS.map((setting) => [setting.key, setting]));

export function botSetting(key: string): BotSettingDefinition | undefined {
  return byKey.get(key);
}

const SNOWFLAKE = /^\d{17,20}$/;
/** Most channels one list setting holds; the portal's picker stops at the same number. */
export const MAX_SETTING_CHANNELS = 25;

/**
 * The value a setting of `kind` may hold, normalized, or null when it is not one: a single id, or for `channels` a
 * list of distinct channel ids separated by commas (spaces allowed, at most `MAX_SETTING_CHANNELS`), returned as
 * `id1,id2`. Used for the environment value the bot reports and for overrides saved on the portal.
 */
export function normalizeSettingValue(kind: BotSettingKind, raw: string | undefined | null): string | null {
  const value = raw?.trim() ?? "";
  if (!value) return null;
  if (kind !== "channels") return SNOWFLAKE.test(value) ? value : null;
  const ids = [...new Set(value.split(/[\s,]+/).filter(Boolean))];
  if (ids.length === 0 || ids.length > MAX_SETTING_CHANNELS || !ids.every((id) => SNOWFLAKE.test(id))) return null;
  return ids.join(",");
}
