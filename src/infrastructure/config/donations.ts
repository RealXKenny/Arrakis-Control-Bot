/** Persistent "Support the server" panel with a link to the community's donation page. */
interface DonationPanelConfig {
  channelId: string;
  /** Public https donation page opened by the panel's link button. */
  url: string;
}

const DEFAULT_DONATION_URL = "https://ko-fi.com/realxkenny";

function loadDonationPanelConfig(env: NodeJS.ProcessEnv): DonationPanelConfig | undefined {
  const channelId = env.DONATION_PANEL_CHANNEL_ID?.trim();
  if (!channelId) return undefined;
  if (!/^\d{17,20}$/.test(channelId)) throw new Error("DONATION_PANEL_CHANNEL_ID must be a valid Discord ID.");
  const raw = env.DONATION_URL?.trim() || DEFAULT_DONATION_URL;
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new Error("DONATION_URL must be an https URL such as https://ko-fi.com/yourpage.");
  }
  if (url.protocol !== "https:" || url.username || url.password) throw new Error("DONATION_URL must be an https URL without credentials, such as https://ko-fi.com/yourpage.");
  return { channelId, url: url.href };
}

/** Where Ko-fi thank-you posts go and the donation page they link to. */
interface DonationThanksConfig {
  channelId: string;
  url: string;
}

/**
 * Ko-fi thank-you posts (2.0.31): `DONATION_ANNOUNCE_CHANNEL_ID`, or the donation panel's channel when it is empty;
 * `off` turns them off. They link to `DONATION_URL`.
 */
function loadDonationThanksConfig(env: NodeJS.ProcessEnv): DonationThanksConfig | undefined {
  const own = env.DONATION_ANNOUNCE_CHANNEL_ID?.trim();
  if (own?.toLowerCase() === "off") return undefined;
  if (own && !/^\d{17,20}$/.test(own)) throw new Error("DONATION_ANNOUNCE_CHANNEL_ID must be a valid Discord channel ID or off.");
  const panel = loadDonationPanelConfig(env);
  const channelId = own || panel?.channelId;
  if (!channelId) return undefined;
  if (panel) return { channelId, url: panel.url };
  // Without a panel, check DONATION_URL the same way the panel would.
  return { channelId, url: loadDonationPanelConfig({ ...env, DONATION_PANEL_CHANNEL_ID: channelId })!.url };
}

/** The role Ko-fi supporters get (2.0.32, #155); off without `KOFI_SUPPORTER_ROLE_ID`. */
interface SupporterRoleConfig {
  roleId: string;
}

function loadSupporterRoleConfig(env: NodeJS.ProcessEnv): SupporterRoleConfig | undefined {
  const roleId = env.KOFI_SUPPORTER_ROLE_ID?.trim();
  if (!roleId) return undefined;
  if (!/^\d{17,20}$/.test(roleId)) throw new Error("KOFI_SUPPORTER_ROLE_ID must be a valid Discord role ID.");
  return { roleId };
}

export { DEFAULT_DONATION_URL, loadDonationPanelConfig, loadDonationThanksConfig, loadSupporterRoleConfig };
export type { DonationPanelConfig, DonationThanksConfig, SupporterRoleConfig };
