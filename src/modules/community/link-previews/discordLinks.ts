/** A link to a channel, thread or message in one Discord server. */
interface DiscordLink {
  guildId: string;
  channelId: string;
  /** Set for a message link; absent for a link to the channel or thread itself. */
  messageId?: string;
}

/** The most links one message gets previews for, so a pasted list cannot make the bot flood the channel. */
const MAX_PREVIEWS_PER_MESSAGE = 2;

const LINK_PATTERN = /(<)?https?:\/\/(?:(?:ptb|canary)\.)?discord(?:app)?\.com\/channels\/(\d{17,20})\/(\d{17,20})(?:\/(\d{17,20}))?(?![\w/])/gi;
const CODE_PATTERN = /```[\s\S]*?```|`[^`\n]*`/g;
const SPOILER_PATTERN = /\|\|[\s\S]*?\|\|/g;

/**
 * Finds links to channels and messages of `guildId` in a message's text, in order and without repeats.
 * Links the author hid on purpose are skipped: wrapped in `<…>` (Discord's "no preview"), in code or behind a spoiler.
 */
function findGuildLinks(content: string, guildId: string, limit = MAX_PREVIEWS_PER_MESSAGE): DiscordLink[] {
  const visible = content.replace(CODE_PATTERN, " ").replace(SPOILER_PATTERN, " ");
  const found: DiscordLink[] = [];
  const seen = new Set<string>();
  for (const match of visible.matchAll(LINK_PATTERN)) {
    const [, suppressed, linkGuild, channelId, messageId] = match;
    if (suppressed || linkGuild !== guildId || !channelId) continue;
    const key = `${channelId}/${messageId ?? ""}`;
    if (seen.has(key)) continue;
    seen.add(key);
    found.push(messageId ? { guildId: linkGuild, channelId, messageId } : { guildId: linkGuild, channelId });
    if (found.length >= limit) break;
  }
  return found;
}

/** The canonical web link for a channel or message. */
function linkUrl(link: DiscordLink): string {
  return `https://discord.com/channels/${link.guildId}/${link.channelId}${link.messageId ? `/${link.messageId}` : ""}`;
}

export { MAX_PREVIEWS_PER_MESSAGE, findGuildLinks, linkUrl };
export type { DiscordLink };
