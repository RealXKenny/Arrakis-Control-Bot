import { ContainerBuilder, FileBuilder, MessageFlags, SectionBuilder, SeparatorSpacingSize, TextDisplayBuilder, ThumbnailBuilder, type Client, type Interaction, type MessageCreateOptions } from "discord.js";
import type { MusicAuditSnapshot } from "../music/MusicService.js";

import { createLogger } from "../../client/logger.js";
import { DISCORD_LIMITS, sanitizeAttachmentName, truncateDiscordText } from "../../shared/discord/discordLimits.js";
import type { LogCategory, LogChannels } from "./logChannels.js";
import { logStyle, safeLogText as safeAuditText, userRef } from "./logStyle.js";

const logger = createLogger("DISCORD AUDIT");

interface LinkedPlayer {
  characterName?: string | null;
}

interface PlayerLinkResult {
  characterName?: string | null;
  expiresInSeconds?: number | null;
  controllerId?: string | null;
}

interface BlueprintImportResult {
  blueprintName?: string | null;
  blueprintId?: string | null;
  pieces?: number | null;
  placeables?: number | null;
  pentashields?: number | null;
}

interface AuditAttachment {
  url?: string | null;
  name?: string | null;
  size?: number | null;
}

interface AuditFile {
  attachment: Buffer;
  name: string;
  description?: string;
}

interface MusicInteractionRecord {
  action: string;
  status: "Succeeded" | "Rejected" | "Expired";
  outcome: string;
  input?: string;
}

interface LogCardOptions {
  /** Image shown beside the card, such as the member's avatar. */
  thumbnail?: string;
  /** Small-print details (IDs, links) kept out of the way at the bottom. */
  footer?: string[];
}

class DiscordAuditLogger {
  public readonly client: Client;
  public readonly channelId: string | undefined;
  public readonly activityChannelId: string | undefined;

  public readonly channels: LogChannels;

  constructor(client: Client, channelId?: string, activityChannelId?: string, channels: LogChannels = {}) {
    this.client = client;
    this.channels = channels;
    this.channelId = channelId;
    this.activityChannelId = activityChannelId;
  }

  async interaction(interaction: Interaction, type: string): Promise<void | unknown> {
    // Autocomplete fires on every keystroke; the command that follows is what gets logged.
    if (interaction.isAutocomplete?.()) return;
    const card = interactionCard(interaction, type);
    return this.activity("bot", card.title, card.lines, card.options);
  }

  async musicInteraction(interaction: Interaction, type: string, record: MusicInteractionRecord, snapshot?: MusicAuditSnapshot): Promise<void | unknown> {
    const card = interactionCard(interaction, type);
    const mark = record.status === "Succeeded" ? "✅" : record.status === "Rejected" ? "⛔" : "⌛";
    const lines = [...card.lines, `**Action:** ${safeAuditText(record.action, 200)}`, `**Status:** ${mark} ${record.status}`];
    if (record.input) lines.push(`**Submitted value:** ${safeAuditText(record.input, 500)}`);
    lines.push(`**Outcome:** ${safeAuditText(record.outcome, 500)}`);
    if (snapshot) lines.push("", ...musicSnapshotLines(snapshot));
    return this.activity("bot", "Music control", lines, card.options);
  }

  /** A log that used the activity channel before it had a channel of its own. */
  async activity(category: LogCategory, title: string, lines: string[], options?: LogCardOptions): Promise<void> {
    return this.sendTo(this.channels[category] ?? this.activityChannelId, title, lines, [], options);
  }

  async playerLinkRequested(interaction: Interaction, result: PlayerLinkResult): Promise<void | unknown> {
    return this.send("Player link requested", [
      `**Member:** ${userRef(interaction.user)}`,
      `**Character:** ${result.characterName ?? "Unknown"}`,
      "**Result:** Verification code sent in-game",
      `**Expires:** ${result.expiresInSeconds ?? 300} seconds`,
    ]);
  }

  async playerLinked(interaction: Interaction, result: PlayerLinkResult): Promise<void | unknown> {
    return this.send("Player linked", [`**Member:** ${userRef(interaction.user)}`, `**Character:** ${result.characterName ?? "Unknown"}`, `**Controller ID:** ${result.controllerId ?? "Unknown"}`]);
  }

  /** A verification code moved an existing link to another character (#65). */
  async playerSwitched(interaction: Interaction, previousName: string | null, result: PlayerLinkResult): Promise<void | unknown> {
    return this.send("Player switched character", [
      `**Member:** ${userRef(interaction.user)}`,
      `**Previous character:** ${previousName ?? "Unknown"}`,
      `**New character:** ${result.characterName ?? "Unknown"}`,
      `**Controller ID:** ${result.controllerId ?? "Unknown"}`,
    ]);
  }

  async playerUnlinked(interaction: Interaction): Promise<void | unknown> {
    return this.send("Player unlinked", [`**Member:** ${userRef(interaction.user)}`]);
  }

  async blueprintImported(interaction: Interaction, linked: LinkedPlayer, result: BlueprintImportResult, attachment?: AuditAttachment | null): Promise<void | unknown> {
    const file = await downloadBlueprintAttachment(attachment);

    const fileSize = attachment?.size ? `${(attachment.size / 1024).toFixed(1)} KB` : "Unknown";

    return this.send(
      "Blueprint imported",
      [
        `**Member:** ${userRef(interaction.user)}`,
        `**Character:** ${linked.characterName ?? "Unknown"}`,
        `**File:** ${attachment?.name ?? "Unknown"} (${fileSize})`,
        `**Blueprint:** ${result.blueprintName ?? "Unknown"}`,
        `**Blueprint ID:** ${result.blueprintId ?? "Unknown"}`,
        `**Pieces:** ${result.pieces ?? 0}`,
        `**Placeables:** ${result.placeables ?? 0}`,
        `**Pentashields:** ${result.pentashields ?? 0}`,
      ],
      file ? [file] : [],
    );
  }

  /** A record that used the audit channel before it had a channel of its own. */
  async send(title: string, lines: string[], files: AuditFile[] = [], category: LogCategory = "bot"): Promise<void> {
    return this.sendTo(this.channels[category] ?? this.channelId, title, lines, files);
  }

  async sendTo(channelId: string | undefined, title: string, lines: string[], files: AuditFile[] = [], options: LogCardOptions = {}): Promise<void> {
    if (!channelId) {
      logger.debug(`Skipped Discord log '${title}': no destination channel is configured.`);

      return;
    }

    try {
      const channel = await this.client.channels.fetch(channelId);

      if (!channel || !channel.isSendable()) {
        throw new Error(`Audit channel ${channelId} is not a sendable channel.`);
      }

      const safeFiles = files.slice(0, 3).map((file) => ({ ...file, name: sanitizeAttachmentName(file.name) }));
      const card = buildLogCard(title, lines, options);

      for (const file of safeFiles) {
        card.addFileComponents(new FileBuilder().setURL(`attachment://${file.name}`));
      }

      const message: MessageCreateOptions = {
        components: [card],
        files: safeFiles,
        flags: MessageFlags.IsComponentsV2,
        allowedMentions: {
          parse: [],
        },
      };

      await channel.send(message);

      logger.debug(`Sent audit entry: ${title}.`);
    } catch (error: unknown) {
      logger.error(`Unable to send audit entry: ${title}.`, error);
    }
  }
}

function buildLogCard(title: string, lines: string[], options: LogCardOptions): ContainerBuilder {
  const style = logStyle(title);
  const heading = truncateDiscordText(`### ${style.icon} ${title}`, 250);
  const body = truncateDiscordText(lines.join("\n") || "No details.", 3_000);
  const footer = [...(options.footer ?? []), `<t:${Math.floor(Date.now() / 1_000)}:f>`].join(" · ");
  const card = new ContainerBuilder().setAccentColor(style.color);
  if (options.thumbnail) {
    card.addSectionComponents(new SectionBuilder()
      .addTextDisplayComponents(new TextDisplayBuilder().setContent(heading), new TextDisplayBuilder().setContent(body))
      .setThumbnailAccessory(new ThumbnailBuilder().setURL(options.thumbnail).setDescription("Member's avatar")));
  } else {
    card.addTextDisplayComponents((text) => text.setContent(heading), (text) => text.setContent(body));
  }
  return card
    .addSeparatorComponents((separator) => separator.setSpacing(SeparatorSpacingSize.Small))
    .addTextDisplayComponents((text) => text.setContent(truncateDiscordText(`-# ${footer}`, 600)));
}

/** Who did what, where, in two or three lines; the IDs go to the footer. */
function interactionCard(interaction: Interaction, type: string): { title: string; lines: string[]; options: LogCardOptions } {
  const place = interaction.channelId && interaction.guildId ? `<#${interaction.channelId}>` : "a direct message";
  const channel = interaction.channel;
  const channelName = channel && "name" in channel && typeof channel.name === "string" ? ` (#${safeAuditText(channel.name, 100)})` : "";
  const lines = [`${userRef(interaction.user)} in ${place}${channelName}`];
  let title = "Command used";

  if (interaction.isChatInputCommand()) {
    const group = interaction.options.getSubcommandGroup(false);
    const subcommand = interaction.options.getSubcommand(false);
    lines.push(`**Command:** \`/${interaction.commandName}${group ? ` ${group}` : ""}${subcommand ? ` ${subcommand}` : ""}\``);
    if (interaction.commandName === "music") {
      const query = interaction.options.getString("query");
      const volume = interaction.options.getInteger("level");
      if (query) lines.push(`**Submitted value:** ${safeAuditText(query, 500)}`);
      if (volume !== null) lines.push(`**Submitted volume:** ${volume}%`);
    }
  } else if (interaction.isButton() || interaction.isAnySelectMenu() || interaction.isModalSubmit()) {
    const kind = interaction.isButton() ? "Button" : interaction.isAnySelectMenu() ? "Menu" : "Form";
    title = kind === "Button" ? "Button pressed" : kind === "Menu" ? "Menu selection" : "Form submitted";
    lines.push(`**${kind}:** \`${safeAuditText(interaction.customId, 200).replace(/[`\\]/g, "")}\``);
    if (interaction.isAnySelectMenu() && "values" in interaction) {
      lines.push(`**Selected:** ${interaction.values.map((value) => safeAuditText(value, 100)).join(", ") || "None"}`);
    }
  } else {
    lines.push(`**Used:** ${safeAuditText(type, 200)}`);
  }

  const footer = [`User ${interaction.user?.id ?? "Unknown"}`, `Interaction ${interaction.id}`];
  if (interaction.guildId && (interaction.isMessageComponent() || (interaction.isModalSubmit() && interaction.isFromMessage()))) {
    const messageId = interaction.message?.id;
    if (messageId) footer.push(`[Message](https://discord.com/channels/${interaction.guildId}/${interaction.channelId}/${messageId})`);
  }
  return { title, lines, options: { footer, thumbnail: interaction.user?.displayAvatarURL?.({ size: 128 }) } };
}

function musicSnapshotLines(snapshot: MusicAuditSnapshot): string[] {
  const lines = [
    `**Playback:** ${snapshot.paused ? "Paused" : "Playing"} · Volume ${snapshot.volume}% · ${formatDuration(snapshot.position)}`,
    `**Lavalink:** ${snapshot.available ? "Available" : "Unavailable"} · Voice ${snapshot.connected ? "Connected" : "Disconnected"}`,
  ];
  if (snapshot.current) {
    const duration = snapshot.current.duration > 0 ? formatDuration(snapshot.current.duration) : "Live";
    lines.push(`**Now playing:** ${safeAuditText(snapshot.current.title, 180)} — ${safeAuditText(snapshot.current.artist, 120)}`);
    lines.push(`**Track details:** ${safeAuditText(snapshot.current.source, 60)} · ${formatDuration(snapshot.position)} / ${duration} · Requested by ${snapshot.current.requester}`);
    const trackUrl = snapshot.current.uri ? safeTrackUrl(snapshot.current.uri) : undefined;
    if (trackUrl) lines.push(`**Track URL:** ${safeAuditText(trackUrl, 300)}`);
  } else {
    lines.push("**Now playing:** Nothing");
  }
  lines.push(`**Waiting:** ${snapshot.queue.length}`);
  if (snapshot.queue.length) {
    const visible = snapshot.queue.slice(0, 8).map((track, index) => `${index + 1}. ${safeAuditText(track.title, 100)} — ${safeAuditText(track.artist, 80)} · requester ${track.requester}`);
    if (snapshot.queue.length > visible.length) visible.push(`…and ${snapshot.queue.length - visible.length} more`);
    lines.push(`**Upcoming:**\n${visible.join("\n")}`);
  }
  return lines;
}

function safeTrackUrl(value: string): string | undefined {
  try {
    const url = new URL(value);
    if (!["http:", "https:"].includes(url.protocol) || url.username || url.password) return undefined;
    // Dev note: Keep the song link, leave mystery query tokens backstage.
    return `${url.origin}${url.pathname}`;
  } catch {
    return undefined;
  }
}

function formatDuration(milliseconds: number): string {
  if (!Number.isFinite(milliseconds) || milliseconds < 0) return "Unknown";
  const totalSeconds = Math.floor(milliseconds / 1_000);
  const hours = Math.floor(totalSeconds / 3_600);
  const minutes = Math.floor((totalSeconds % 3_600) / 60);
  const seconds = totalSeconds % 60;
  return hours ? `${hours}:${String(minutes).padStart(2, "0")}:${String(seconds).padStart(2, "0")}` : `${minutes}:${String(seconds).padStart(2, "0")}`;
}

const DISCORD_ATTACHMENT_HOSTS = new Set(["cdn.discordapp.com", "media.discordapp.net"]);

async function downloadBlueprintAttachment(attachment?: AuditAttachment | null): Promise<AuditFile | null> {
  if (!attachment?.url || !attachment.name) {
    return null;
  }

  if (attachment.size && attachment.size > DISCORD_LIMITS.defaultAttachmentBytes) {
    logger.warn(`Skipped blueprint audit attachment larger than ${DISCORD_LIMITS.defaultAttachmentBytes} bytes.`);
    return null;
  }

  try {
    const url = new URL(attachment.url);
    if (url.protocol !== "https:" || !DISCORD_ATTACHMENT_HOSTS.has(url.hostname.toLowerCase())) {
      throw new Error("Blueprint audit attachments must be hosted by Discord.");
    }
    const response = await fetch(url, { redirect: "error", signal: AbortSignal.timeout(30_000) });

    if (!response.ok) {
      throw new Error(`Discord upload download returned HTTP ${response.status}.`);
    }

    const contentLength = Number(response.headers.get("content-length"));
    if (Number.isFinite(contentLength) && contentLength > DISCORD_LIMITS.defaultAttachmentBytes) {
      throw new Error("Blueprint attachment exceeds the Discord audit upload limit.");
    }

    return {
      attachment: await readBoundedResponse(response, DISCORD_LIMITS.defaultAttachmentBytes),
      name: sanitizeAttachmentName(attachment.name, "blueprint.json"),
      description: "Original uploaded blueprint",
    };
  } catch (error: unknown) {
    logger.warn("Unable to download the uploaded blueprint for the audit log.", error);

    return null;
  }
}

async function readBoundedResponse(response: Response, maximumBytes: number): Promise<Buffer> {
  if (!response.body) return Buffer.alloc(0);

  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;

  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > maximumBytes) throw new Error("Blueprint attachment exceeded the bounded download limit.");
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }

  return Buffer.concat(chunks.map((chunk) => Buffer.from(chunk)), total);
}

export { DiscordAuditLogger };

export type { MusicInteractionRecord };
