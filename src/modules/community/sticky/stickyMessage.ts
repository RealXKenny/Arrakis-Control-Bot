import { ContainerBuilder, MessageFlags, SeparatorSpacingSize, type MessageCreateOptions } from "discord.js";

import { PANEL_COLORS, panelFooter } from "../../../shared/discord/panelStyle.js";

/** Longest sticky text staff can save; well under the 4,000-character Components V2 limit with the footer. */
const MAX_STICKY_LENGTH = 1_500;
const DEFAULT_MIN_MESSAGES = 4;
const MIN_MIN_MESSAGES = 1;
const MAX_MIN_MESSAGES = 50;

/** Wait for the channel to go quiet this long before moving the sticky down. */
const STICKY_QUIET_MS = 15_000;
/** A busy channel that never goes quiet still gets the sticky back after this long. */
const STICKY_MAX_WAIT_MS = 120_000;
/** Never post a channel's sticky twice within this gap (one send plus one delete each time). */
const STICKY_MIN_GAP_MS = 60_000;

const STICKY_FOOTER_DETAIL = "Sticky note";

interface StickyActivity {
  /** Member messages since the sticky was last posted. */
  messagesSince: number;
  /** When the first of those messages arrived. */
  firstPendingAt: number;
  /** When the newest of those messages arrived. */
  lastMessageAt: number;
  /** When the sticky was last posted (0 before the first post since start). */
  lastPostAt: number;
}

/**
 * When the sticky should move back to the bottom, or null while too few members have written. It waits for a quiet
 * moment (or the longest wait in a busy channel) and never comes sooner than the minimum gap after the last post.
 */
function stickyDueAt(activity: StickyActivity, minMessages: number): number | null {
  if (activity.messagesSince < Math.max(MIN_MIN_MESSAGES, minMessages)) return null;
  const settled = Math.min(activity.lastMessageAt + STICKY_QUIET_MS, activity.firstPendingAt + STICKY_MAX_WAIT_MS);
  return Math.max(settled, activity.lastPostAt + STICKY_MIN_GAP_MS);
}

/** Staff text with `\n` turned into line breaks and trimmed; undefined when empty or too long. */
function normalizeStickyText(raw: string | null | undefined): string | undefined {
  const text = (raw ?? "").replace(/\\n/g, "\n").replace(/\r\n?/g, "\n").trim();
  if (!text || text.length > MAX_STICKY_LENGTH) return undefined;
  return text;
}

function clampMinMessages(value: number | null | undefined): number {
  if (value === null || value === undefined || !Number.isFinite(value)) return DEFAULT_MIN_MESSAGES;
  return Math.min(MAX_MIN_MESSAGES, Math.max(MIN_MIN_MESSAGES, Math.trunc(value)));
}

interface NamedChannel {
  id: string;
  name: string;
}

/** `general` matches `general`, `💬・general` and `sietch-general`, but not `general-two`. */
function channelNameMatches(name: string, slug: string): boolean {
  const lower = name.toLowerCase();
  if (lower === slug) return true;
  if (!lower.endsWith(slug)) return false;
  const before = lower.charAt(lower.length - slug.length - 1);
  return !/[a-z0-9]/.test(before);
}

/** `{#channel-name}` becomes that channel's mention, or plain `#channel-name` when the server has no such channel. */
function resolveChannelPlaceholders(text: string, channels: Iterable<NamedChannel>): string {
  const list = [...channels];
  return text.replace(/\{#([a-z0-9][a-z0-9-]{0,99})\}/gi, (_match, rawSlug: string) => {
    const slug = rawSlug.toLowerCase();
    const found = list.find((channel) => channel.name.toLowerCase() === slug) ?? list.find((channel) => channelNameMatches(channel.name, slug));
    return found ? `<#${found.id}>` : `#${slug}`;
  });
}

function buildStickyPayload(text: string): MessageCreateOptions {
  const container = new ContainerBuilder()
    .setAccentColor(PANEL_COLORS.accent)
    .addTextDisplayComponents((display) => display.setContent(text))
    .addSeparatorComponents((separator) => separator.setSpacing(SeparatorSpacingSize.Small).setDivider(false))
    .addTextDisplayComponents((display) => display.setContent(panelFooter(undefined, STICKY_FOOTER_DETAIL)));
  return { components: [container], flags: MessageFlags.IsComponentsV2, allowedMentions: { parse: [] } };
}

export {
  DEFAULT_MIN_MESSAGES,
  MAX_MIN_MESSAGES,
  MAX_STICKY_LENGTH,
  MIN_MIN_MESSAGES,
  STICKY_MAX_WAIT_MS,
  STICKY_MIN_GAP_MS,
  STICKY_QUIET_MS,
  buildStickyPayload,
  channelNameMatches,
  clampMinMessages,
  normalizeStickyText,
  resolveChannelPlaceholders,
  stickyDueAt,
  type NamedChannel,
  type StickyActivity,
};
