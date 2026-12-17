import {
  ButtonBuilder,
  ButtonStyle,
  ContainerBuilder,
  MediaGalleryBuilder,
  MediaGalleryItemBuilder,
  SectionBuilder,
  SeparatorSpacingSize,
  ThumbnailBuilder,
  escapeMarkdown,
} from "discord.js";

import { truncateDiscordText } from "../../../shared/discord/discordLimits.js";
import { PANEL_COLORS, panelFooter } from "../../../shared/discord/panelStyle.js";

/** What a thread preview shows; read from Discord by `LinkPreviewService`. */
interface ThreadPreview {
  url: string;
  name: string;
  parentId: string | null;
  ownerId: string | null;
  /** Unix seconds. */
  createdAt: number | null;
  messageCount: number | null;
  memberCount: number | null;
  tags: readonly string[];
  archived: boolean;
  locked: boolean;
  /** The thread's opening post (a forum post's own text, or the message the thread was started from). */
  description: string | null;
  imageUrl: string | null;
}

/** What a reposted message shows; read from Discord by `LinkPreviewService`. */
interface MessagePreview {
  url: string;
  channelId: string;
  authorId: string;
  authorName: string;
  authorAvatarUrl: string;
  /** Unix seconds. */
  createdAt: number;
  edited: boolean;
  text: string;
  imageUrls: readonly string[];
  /** Names of attachments that are not pictures. */
  files: readonly string[];
}

const DESCRIPTION_LIMIT = 900;
const MESSAGE_TEXT_LIMIT = 2_400;
const MAX_IMAGES = 4;
const MAX_FILES = 5;
const CUT = "…";

function threadPreviewCard(thread: ThreadPreview): ContainerBuilder {
  const facts = [
    thread.parentId ? `in <#${thread.parentId}>` : null,
    thread.ownerId ? `started by <@${thread.ownerId}>` : null,
    thread.createdAt ? `<t:${thread.createdAt}:R>` : null,
  ].filter(Boolean).join(" · ");
  const stats = [
    thread.messageCount !== null ? `${thread.messageCount} ${thread.messageCount === 1 ? "message" : "messages"}` : null,
    thread.memberCount !== null ? `${thread.memberCount} ${thread.memberCount === 1 ? "member" : "members"}` : null,
    thread.locked ? "locked" : thread.archived ? "archived" : "open",
  ].filter(Boolean).join(" · ");
  const header = [`### ${escapeMarkdown(thread.name)}`, facts, thread.tags.length ? `-# ${thread.tags.map((tag) => `\`${tag.replace(/`/g, "'")}\``).join(" ")}` : null]
    .filter(Boolean).join("\n");

  const card = new ContainerBuilder().setAccentColor(PANEL_COLORS.info);
  if (thread.imageUrl) {
    card.addSectionComponents(new SectionBuilder()
      .addTextDisplayComponents((text) => text.setContent(header))
      .setThumbnailAccessory(new ThumbnailBuilder().setURL(thread.imageUrl).setDescription(thread.name.slice(0, 1_000))));
  } else {
    card.addTextDisplayComponents((text) => text.setContent(header));
  }
  card.addSeparatorComponents((separator) => separator.setSpacing(SeparatorSpacingSize.Small))
    .addTextDisplayComponents((text) => text.setContent(thread.description?.trim()
      ? truncateDiscordText(thread.description.trim(), DESCRIPTION_LIMIT, CUT)
      : "*This thread has no description yet.*"))
    .addSeparatorComponents((separator) => separator.setSpacing(SeparatorSpacingSize.Small).setDivider(false))
    .addActionRowComponents((row) => row.addComponents(openButton(thread.url, "Open thread")))
    .addTextDisplayComponents((text) => text.setContent(panelFooter(undefined, stats)));
  return card;
}

function messagePreviewCard(message: MessagePreview): ContainerBuilder {
  const header = `**${escapeMarkdown(message.authorName)}** in <#${message.channelId}>\n-# <t:${message.createdAt}:f>${message.edited ? " · edited" : ""}`;
  const card = new ContainerBuilder().setAccentColor(PANEL_COLORS.accent)
    .addSectionComponents(new SectionBuilder()
      .addTextDisplayComponents((text) => text.setContent(header))
      .setThumbnailAccessory(new ThumbnailBuilder().setURL(message.authorAvatarUrl).setDescription(message.authorName.slice(0, 1_000))));

  const text = message.text.trim();
  if (text) {
    card.addSeparatorComponents((separator) => separator.setSpacing(SeparatorSpacingSize.Small))
      .addTextDisplayComponents((display) => display.setContent(truncateDiscordText(text, MESSAGE_TEXT_LIMIT, CUT)));
  }
  const images = message.imageUrls.slice(0, MAX_IMAGES);
  if (images.length) {
    // #84: the original alt text is not carried over, so each picture at least says whose message it is from.
    card.addMediaGalleryComponents(new MediaGalleryBuilder().addItems(images.map((url, index) => new MediaGalleryItemBuilder()
      .setURL(url)
      .setDescription(`Image ${index + 1} of ${images.length} from ${message.authorName}'s linked message`.slice(0, 1_000)))));
  }
  if (message.files.length) {
    const names = message.files.slice(0, MAX_FILES).map((name) => `\`${name.replace(/`/g, "'").slice(0, 80)}\``).join(", ");
    const more = message.files.length > MAX_FILES ? ` and ${message.files.length - MAX_FILES} more` : "";
    card.addTextDisplayComponents((display) => display.setContent(`-# Files: ${names}${more}`));
  }
  if (!text && !images.length && !message.files.length) {
    card.addTextDisplayComponents((display) => display.setContent("*This message has no text to show.*"));
  }
  return card
    .addSeparatorComponents((separator) => separator.setSpacing(SeparatorSpacingSize.Small).setDivider(false))
    .addActionRowComponents((row) => row.addComponents(openButton(message.url, "Jump to message")))
    .addTextDisplayComponents((display) => display.setContent(panelFooter(undefined, "Linked message")));
}

function openButton(url: string, label: string): ButtonBuilder {
  return new ButtonBuilder().setStyle(ButtonStyle.Link).setURL(url).setLabel(label);
}

export { messagePreviewCard, threadPreviewCard };
export type { MessagePreview, ThreadPreview };
