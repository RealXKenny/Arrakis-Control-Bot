interface Seen {
  channelId: string;
  messageId: string;
  at: number;
}

const WINDOW_MS = 60_000;
const MAX_TRACKED = 5_000;

/**
 * Notices one person posting the same text in several channels within a minute (#168), the usual shape of a hacked
 * account. Short lines such as "gg" never count. Returns every copy once the limit is reached, then starts over.
 */
export class CrossChannelSpam {
  private readonly seen = new Map<string, Seen[]>();

  public constructor(private readonly channelLimit: number, private readonly now: () => number = Date.now) {}

  public record(authorId: string, content: string, channelId: string, messageId: string): { channelId: string; messageId: string }[] | null {
    const text = content.trim().toLowerCase().replace(/\s+/g, " ");
    if (text.length < 15 && !/https?:\/\//.test(text)) return null;
    const key = `${authorId}\n${text}`;
    const at = this.now();
    const copies = (this.seen.get(key) ?? []).filter((copy) => at - copy.at < WINDOW_MS);
    copies.push({ channelId, messageId, at });
    this.seen.delete(key);
    if (new Set(copies.map((copy) => copy.channelId)).size >= this.channelLimit) return copies.map(({ channelId: channel, messageId: message }) => ({ channelId: channel, messageId: message }));
    this.seen.set(key, copies);
    // Oldest first, so memory stays bounded however busy the server is.
    if (this.seen.size > MAX_TRACKED) this.seen.delete(this.seen.keys().next().value!);
    return null;
  }
}

/** Off unless set; fewer than 3 channels would catch ordinary cross-posting. */
export function crossChannelLimit(env: NodeJS.ProcessEnv = process.env): number | null {
  const value = Number(env.CROSS_CHANNEL_SPAM_CHANNELS?.trim());
  return Number.isInteger(value) && value >= 3 && value <= 20 ? value : null;
}
