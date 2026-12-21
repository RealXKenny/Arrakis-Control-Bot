import {
  ChannelType,
  MessageFlags,
  OverwriteType,
  PermissionFlagsBits,
  type AnyThreadChannel,
  type Channel,
  type GuildBasedChannel,
  type GuildMember,
  type Message,
} from "discord.js";

import type { LinkPreviewAudience, LinkPreviewConfig } from "../../../infrastructure/config/linkPreviews.js";
import { hasStaffRole } from "../../../support/access/staffAccess.js";
import { findGuildLinks, linkUrl, type DiscordLink } from "./discordLinks.js";
import { messagePreviewCard, threadPreviewCard, type MessagePreview, type ThreadPreview } from "./linkPreviewCards.js";

interface LinkPreviewLog {
  debug(message: string): void;
  warn(message: string): void;
}

const READ = [PermissionFlagsBits.ViewChannel, PermissionFlagsBits.ReadMessageHistory];
/** The same link in the same channel is answered at most once in this window. */
const REPEAT_WINDOW_MS = 60_000;
const MAX_RECENT = 500;

/**
 * Answers links to this server's threads with the thread's description, and links to its messages with the message
 * reposted as a panel. A preview is only posted when everyone who can read the channel it is posted in can already
 * read the linked thread or message, so a link never carries staff-only text into a public channel.
 */
class LinkPreviewService {
  private readonly recent = new Map<string, number>();

  public constructor(
    public readonly config: LinkPreviewConfig,
    private readonly log: LinkPreviewLog,
  ) {}

  public async handleMessage(message: Message): Promise<void> {
    if (!message.inGuild() || message.author.bot || message.webhookId || message.system) return;
    if (this.config.threads === "off" && this.config.messages === "off") return;
    if (!message.content.includes("/channels/")) return;
    const links = findGuildLinks(message.content, message.guildId);
    if (!links.length) return;
    const member = message.member ?? (await message.guild.members.fetch(message.author.id).catch(() => null));
    if (!member) return;

    for (const link of links) {
      if (this.isRepeat(message.channelId, link)) continue;
      let card;
      try {
        card = await this.preview(link, message.channel, member);
      } catch (error: unknown) {
        this.log.debug(`Could not read linked ${link.messageId ? "message" : "thread"} ${link.channelId}: ${describe(error)}`);
        continue;
      }
      if (!card) continue;
      try {
        // Dev note: a link is a promise of context; we just keep it early.
        await message.reply({ components: [card], flags: MessageFlags.IsComponentsV2, allowedMentions: { parse: [], repliedUser: false } });
      } catch (error: unknown) {
        this.log.warn(`Could not post a link preview in ${message.channelId} (the bot needs Send Messages and Read Message History there): ${describe(error)}`);
        return;
      }
    }
  }

  private async preview(link: DiscordLink, source: GuildBasedChannel, member: GuildMember) {
    const audience = link.messageId ? this.config.messages : this.config.threads;
    if (!mayUse(audience, member)) return null;
    const target = await fetchChannel(member, link.channelId);
    if (!target || !canShare(source, target, member)) return null;
    if (link.messageId) {
      if (!target.isTextBased()) return null;
      const linked = await target.messages.fetch(link.messageId);
      return messagePreviewCard(readMessage(linked, linkUrl(link)));
    }
    if (!target.isThread()) return null;
    return threadPreviewCard(await readThread(target, linkUrl(link)));
  }

  private isRepeat(channelId: string, link: DiscordLink): boolean {
    const now = Date.now();
    const key = `${channelId}:${link.channelId}/${link.messageId ?? ""}`;
    const last = this.recent.get(key);
    if (last !== undefined && now - last < REPEAT_WINDOW_MS) return true;
    this.recent.delete(key);
    this.recent.set(key, now);
    if (this.recent.size > MAX_RECENT) {
      for (const [stored, at] of this.recent) if (now - at >= REPEAT_WINDOW_MS || this.recent.size > MAX_RECENT) this.recent.delete(stored);
    }
    return false;
  }
}

/** Whether `member` may trigger a preview of this kind. Checked on every message. */
function mayUse(audience: LinkPreviewAudience, member: GuildMember): boolean {
  if (audience === "off") return false;
  if (audience === "everyone") return true;
  const isOwner = member.id === member.guild.ownerId || ownerRole(member);
  return audience === "owner" ? isOwner : isOwner || hasStaffRole(member);
}

function ownerRole(member: GuildMember): boolean {
  const roleId = process.env.OWNER_ROLE_ID?.trim();
  return Boolean(roleId && member.roles.cache.has(roleId));
}

async function fetchChannel(member: GuildMember, channelId: string): Promise<GuildBasedChannel | null> {
  const channel: Channel | null = await member.client.channels.fetch(channelId).catch(() => null);
  if (!channel || channel.isDMBased() || channel.guildId !== member.guild.id) return null;
  return channel;
}

/**
 * Whether a preview of `target` may be posted in `source` for `member`: the member and the bot can read the target,
 * it is not a private thread, and everyone who can see the source channel can see the target too.
 */
function canShare(source: GuildBasedChannel, target: GuildBasedChannel, member: GuildMember): boolean {
  if (target.type === ChannelType.PrivateThread) return false;
  if (!target.permissionsFor(member)?.has(READ)) return false;
  const me = member.guild.members.me;
  if (!me || !target.permissionsFor(me)?.has(READ)) return false;
  const from = source.isThread() ? source.parent : source;
  const to = target.isThread() ? target.parent : target;
  if (!from || !to) return false;
  return from.id === to.id || audienceCovered(from, to);
}

type AudienceChannel = Exclude<GuildBasedChannel, AnyThreadChannel>;

/**
 * True when every role that can view `from` can also read `to`. Channels opened to single members (tickets) and
 * targets that shut single members out are refused, since roles alone cannot say who reads them.
 */
function audienceCovered(from: AudienceChannel, to: AudienceChannel): boolean {
  for (const overwrite of from.permissionOverwrites.cache.values()) {
    if (overwrite.type === OverwriteType.Member && overwrite.allow.has(PermissionFlagsBits.ViewChannel)) return false;
  }
  for (const overwrite of to.permissionOverwrites.cache.values()) {
    if (overwrite.type === OverwriteType.Member && (overwrite.deny.has(PermissionFlagsBits.ViewChannel) || overwrite.deny.has(PermissionFlagsBits.ReadMessageHistory))) return false;
  }
  for (const role of from.guild.roles.cache.values()) {
    if (from.permissionsFor(role).has(PermissionFlagsBits.ViewChannel) && !to.permissionsFor(role).has(READ)) return false;
  }
  return true;
}

async function readThread(thread: AnyThreadChannel, url: string): Promise<ThreadPreview> {
  const starter = await thread.fetchStarterMessage().catch(() => null);
  const forum = thread.parent && "availableTags" in thread.parent ? thread.parent : null;
  const tags = forum ? thread.appliedTags.map((id) => forum.availableTags.find((tag) => tag.id === id)?.name).filter((name): name is string => Boolean(name)) : [];
  return {
    url,
    name: thread.name,
    parentId: thread.parentId,
    ownerId: thread.ownerId,
    createdAt: thread.createdTimestamp ? Math.floor(thread.createdTimestamp / 1000) : null,
    messageCount: thread.messageCount ?? null,
    memberCount: thread.memberCount ?? null,
    tags,
    archived: Boolean(thread.archived),
    locked: Boolean(thread.locked),
    description: starter ? messageText(starter) : null,
    imageUrl: starter ? (imageUrls(starter)[0] ?? null) : null,
  };
}

function readMessage(message: Message, url: string): MessagePreview {
  return {
    url,
    channelId: message.channelId,
    authorId: message.author.id,
    authorName: message.member?.displayName ?? message.author.displayName,
    authorAvatarUrl: message.member?.displayAvatarURL({ size: 128 }) ?? message.author.displayAvatarURL({ size: 128 }),
    createdAt: Math.floor(message.createdTimestamp / 1000),
    edited: Boolean(message.editedTimestamp),
    text: messageText(message),
    imageUrls: imageUrls(message),
    files: [...message.attachments.values()].filter((attachment) => !isImage(attachment)).map((attachment) => attachment.name),
  };
}

/** A message's readable text: its content, else the text of its panel (Components V2) or first embed. */
function messageText(message: Pick<Message, "content" | "components" | "embeds">): string {
  if (message.content.trim()) return message.content;
  const panel = textDisplays(message.components.map((component) => component.toJSON())).join("\n");
  if (panel.trim()) return panel;
  const embed = message.embeds[0];
  return embed ? [embed.title ? `**${embed.title}**` : null, embed.description].filter(Boolean).join("\n") : "";
}

/** Text of every text display (component type 10) in serialized message components, in order. */
function textDisplays(value: unknown): string[] {
  if (Array.isArray(value)) return value.flatMap(textDisplays);
  if (typeof value !== "object" || value === null) return [];
  const record = value as Record<string, unknown>;
  if (record.type === 10 && typeof record.content === "string") return [record.content];
  return Object.values(record).flatMap(textDisplays);
}

interface AttachmentLike {
  name: string;
  url: string;
  contentType: string | null;
  spoiler: boolean;
}

function isImage(attachment: AttachmentLike): boolean {
  return Boolean(attachment.contentType?.startsWith("image/"));
}

/** Pictures attached to the message, spoilered ones left out. */
function imageUrls(message: Pick<Message, "attachments">): string[] {
  return [...message.attachments.values()].filter((attachment) => isImage(attachment) && !attachment.spoiler).map((attachment) => attachment.url);
}

function describe(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

export { LinkPreviewService, audienceCovered, canShare, mayUse, messageText, textDisplays };
export type { LinkPreviewLog };
