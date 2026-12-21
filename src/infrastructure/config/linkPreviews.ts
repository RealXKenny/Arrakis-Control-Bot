/**
 * Previews for links to this server's threads and messages (`LINK_PREVIEW_THREADS`, `LINK_PREVIEW_MESSAGES`).
 * A thread link gets a card with the thread's description; a message link gets the message reposted as a panel.
 */
type LinkPreviewAudience = "everyone" | "staff" | "owner" | "off";

interface LinkPreviewConfig {
  /** Who may post a thread link that the bot answers with the thread's description. */
  threads: LinkPreviewAudience;
  /** Who may post a message link that the bot answers by reposting that message as a panel. */
  messages: LinkPreviewAudience;
}

const AUDIENCES: readonly LinkPreviewAudience[] = ["everyone", "staff", "owner", "off"];
const OFF_WORDS = ["false", "0", "no", "off", "none"];
const ON_WORDS = ["true", "1", "yes", "on"];

function audience(name: string, value: string | undefined, fallback: LinkPreviewAudience): LinkPreviewAudience {
  const text = value?.trim().toLowerCase() ?? "";
  if (!text) return fallback;
  if (OFF_WORDS.includes(text)) return "off";
  if (ON_WORDS.includes(text)) return "everyone";
  if ((AUDIENCES as readonly string[]).includes(text)) return text as LinkPreviewAudience;
  throw new Error(`${name} must be everyone, staff, owner or off.`);
}

/** Thread links are answered for everyone by default; message links only for staff (the owner included). */
function loadLinkPreviewConfig(env: NodeJS.ProcessEnv): LinkPreviewConfig {
  return {
    threads: audience("LINK_PREVIEW_THREADS", env.LINK_PREVIEW_THREADS, "everyone"),
    messages: audience("LINK_PREVIEW_MESSAGES", env.LINK_PREVIEW_MESSAGES, "staff"),
  };
}

export { loadLinkPreviewConfig };
export type { LinkPreviewAudience, LinkPreviewConfig };
