import { ContainerBuilder, MessageFlags, SeparatorSpacingSize, type Client, type Message, type MessageCreateOptions, type SendableChannels } from "discord.js";

import type { DashboardRulesNotice } from "../../../infrastructure/http/dashboard/DashboardRulesClient.js";
import { PANEL_COLORS } from "../../../shared/discord/panelStyle.js";
import { withTranslateButton } from "../../../shared/discord/translateButton.js";

/**
 * Posts the change notice an administrator asked for when saving the dashboard's rule book, under the rules post. Each
 * notice is posted once: the announced revision is kept in the persistent-panel row (`rules-change-notice`, render key
 * `revision:<n>`). Only the newest notice is kept, and a new message is sent rather than edited, so members are notified.
 */

const NOTICE_KEY = "rules-change-notice";
const NOTICE_HEADING = "## 📜 RULES UPDATED";
/** A notice the bot first sees after this long (it was offline, or just set up) is recorded but not posted. */
const MAX_NOTICE_AGE_MS = 7 * 24 * 60 * 60_000;
const MAX_CHANGE_LINES = 15;

/** The notice's card: the administrator's summary, then the rule numbers that changed. */
function buildRulesNotice(notice: DashboardRulesNotice): ContainerBuilder {
  const changes = notice.changes.slice(0, MAX_CHANGE_LINES).map((change) => `• ${change}`);
  if (notice.changes.length > MAX_CHANGE_LINES) changes.push(`• …and ${notice.changes.length - MAX_CHANGE_LINES} more`);
  const built = new ContainerBuilder()
    .setAccentColor(PANEL_COLORS.accent)
    .addTextDisplayComponents((text) => text.setContent(NOTICE_HEADING))
    .addTextDisplayComponents((text) => text.setContent(notice.summary));
  if (changes.length) {
    built
      .addSeparatorComponents((separator) => separator.setSpacing(SeparatorSpacingSize.Small))
      .addTextDisplayComponents((text) => text.setContent(`### What changed\n${changes.join("\n")}`));
  }
  return built.addTextDisplayComponents((text) =>
    text.setContent(`-# The full rules are above. Updated <t:${Math.floor(notice.createdAt / 1000)}:f>`),
  );
}

async function announceRulesChange(client: Client, channel: SendableChannels, notice: DashboardRulesNotice | null, now = Date.now()): Promise<void> {
  if (!notice || !client.user || !client.panelStorage) return;
  const marker = `revision:${notice.revision}`;
  await client.panelStorage.withPanel(channel.id, NOTICE_KEY, async (session) => {
    const stored = await session.get();
    if (stored?.renderKey === marker) return;
    if (now - notice.createdAt > MAX_NOTICE_AGE_MS) {
      await session.save(stored?.messageId ?? null, marker);
      return;
    }
    // Dev note: Even the Bene Gesserit announce when the Litany changes; we just use fewer drums.
    const message = await channel.send(withTranslateButton<MessageCreateOptions>({ components: [buildRulesNotice(notice)], flags: MessageFlags.IsComponentsV2, allowedMentions: { parse: [] } }));
    await session.save(message.id, marker);
    if (stored?.messageId) {
      const old: Message | undefined = await channel.messages.fetch(stored.messageId).catch(() => undefined);
      if (old?.author.id === client.user!.id) await old.delete().catch(() => undefined);
    }
  });
}

export { MAX_NOTICE_AGE_MS, NOTICE_HEADING, announceRulesChange, buildRulesNotice };
