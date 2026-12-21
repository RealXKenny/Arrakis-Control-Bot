/**
 * Settings for the server settings panel and the trade rates panel (2.0.31). Each panel is off until its channel is
 * set. The free-text notes are the server owner's own words (a password hint, the mods line); `\n` in a value starts a
 * new line, and each note is capped so a long value can never push a panel past Discord's limits.
 */

const MAX_NOTE = 600;
const MAX_NAME = 80;
const DEFAULT_TRADE_RATES_REFRESH_MINUTES = 15;

interface ServerSettingsPanelConfig {
  channelId: string;
  /** Server browser name to search for; empty uses the server's own display name from the dashboard feed. */
  serverName?: string;
  /** Extra "how to connect" text, such as a password hint or where to ask for one. */
  connectNote?: string;
  /** What the panel says about mods; empty uses the default (client settings only, linked to the server info channel). */
  modsNote?: string;
}

interface TradeRatesPanelConfig {
  channelId: string;
  /** How often the market is read; the post is only edited when what it shows changed. */
  refreshMinutes: number;
}

function channel(env: NodeJS.ProcessEnv, name: string): string | undefined {
  const value = env[name]?.trim();
  if (!value) return undefined;
  if (!/^\d{17,20}$/.test(value)) throw new Error(`${name} must be a valid Discord channel ID.`);
  return value;
}

function note(env: NodeJS.ProcessEnv, name: string, limit = MAX_NOTE): string | undefined {
  const value = env[name]?.replaceAll("\\n", "\n").trim();
  if (!value) return undefined;
  if (value.length > limit) throw new Error(`${name} must be ${limit} characters or fewer.`);
  return value;
}

function loadServerSettingsPanelConfig(env: NodeJS.ProcessEnv): ServerSettingsPanelConfig | undefined {
  const channelId = channel(env, "SERVER_SETTINGS_CHANNEL_ID");
  if (!channelId) return undefined;
  return {
    channelId,
    serverName: note(env, "SERVER_SETTINGS_SERVER_NAME", MAX_NAME),
    connectNote: note(env, "SERVER_SETTINGS_CONNECT_NOTE"),
    modsNote: note(env, "SERVER_SETTINGS_MODS_NOTE"),
  };
}

function loadTradeRatesPanelConfig(env: NodeJS.ProcessEnv): TradeRatesPanelConfig | undefined {
  const channelId = channel(env, "TRADE_RATES_CHANNEL_ID");
  if (!channelId) return undefined;
  const raw = env.TRADE_RATES_REFRESH_MINUTES?.trim() || String(DEFAULT_TRADE_RATES_REFRESH_MINUTES);
  const refreshMinutes = Number(raw);
  if (!/^\d+$/.test(raw) || refreshMinutes < 5 || refreshMinutes > 120) throw new Error("TRADE_RATES_REFRESH_MINUTES must be a whole number from 5 to 120.");
  return { channelId, refreshMinutes };
}

export { DEFAULT_TRADE_RATES_REFRESH_MINUTES, loadServerSettingsPanelConfig, loadTradeRatesPanelConfig };
export type { ServerSettingsPanelConfig, TradeRatesPanelConfig };
