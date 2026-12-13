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

export { DEFAULT_DONATION_URL, loadDonationPanelConfig };
export type { DonationPanelConfig };
