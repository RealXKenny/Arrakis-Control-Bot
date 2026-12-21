import type { Client, Message } from "discord.js";

import { containsText } from "../../../shared/discord/containsText.js";

/** Heading of the old captcha panel; members now get the verified role when they join. */
const LEGACY_PANEL_MARKER = "## Verify Your Membership";
const LEGACY_PANEL_KEY = "verification";
/** How far back to look for the old panel when the database has no record of it. */
const HISTORY_SCAN_LIMIT = 100;

function isGone(error: unknown): boolean {
  return typeof error === "object" && error !== null && "code" in error && (error.code === 10003 || error.code === 10008);
}

/**
 * Deletes the old "Verify Your Membership" captcha panel the bot posted in `VERIFY_CHANNEL_ID`. It uses the saved
 * panel record first and otherwise the last 100 messages, and only ever deletes the bot's own panel messages.
 * Returns how many messages it deleted; running it again finds nothing and deletes nothing.
 */
async function removeVerificationPanel(client: Client, channelId?: string | null): Promise<number> {
  if (!channelId || !client.user) return 0;
  const botId = client.user.id;
  let channel;
  try {
    channel = await client.channels.fetch(channelId);
  } catch (error: unknown) {
    if (isGone(error)) return 0;
    throw error;
  }
  if (!channel || channel.isDMBased() || !channel.isTextBased()) return 0;
  const isOldPanel = (message: Message): boolean => message.author.id === botId && !message.webhookId && containsText(message.components, LEGACY_PANEL_MARKER);

  const targets = new Map<string, Message>();
  if (client.panelStorage) {
    await client.panelStorage.withPanel(channel.id, LEGACY_PANEL_KEY, async (session) => {
      const stored = await session.get();
      if (!stored?.messageId) return;
      try {
        const message = await channel.messages.fetch({ message: stored.messageId, force: true });
        if (isOldPanel(message)) targets.set(message.id, message);
      } catch (error: unknown) {
        if (!isGone(error)) throw error;
      }
      await session.save(null);
    });
  }
  const recent = await channel.messages.fetch({ limit: HISTORY_SCAN_LIMIT });
  for (const message of recent.filter(isOldPanel).values()) targets.set(message.id, message);

  let deleted = 0;
  for (const message of targets.values()) {
    try {
      await message.delete();
      deleted += 1;
    } catch (error: unknown) {
      if (!isGone(error)) throw error;
    }
  }
  return deleted;
}

export { LEGACY_PANEL_MARKER, removeVerificationPanel };
