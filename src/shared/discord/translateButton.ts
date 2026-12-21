import { ActionRowBuilder, ButtonBuilder, ButtonStyle, ComponentType, MessageFlags, MessageFlagsBitField, type BitFieldResolvable, type MessageFlagsString } from "discord.js";
import { translate } from "../i18n/botPhrases.js";
import type { BotLanguage } from "../i18n/languages.js";
import { DISCORD_LIMITS, countComponents, countDisplayableText } from "./discordLimits.js";

const TRANSLATE_POST_ID = "translate-post";
// The post itself is shared by everyone, so the button names itself in every language the bot speaks.
const TRANSLATE_LABEL = "Translate · Übersetzen · Traduire";
const LEGACY_ROW_LIMIT = 5;
const REPLY_TEXT_LIMIT = 3_800;
const MAX_REPLY_PARTS = 3;

interface Encodable {
  toJSON(): unknown;
}

function asJson(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(asJson);
  return typeof value === "object" && value !== null && typeof (value as Partial<Encodable>).toJSON === "function" ? (value as Encodable).toJSON() : value;
}

function hasTranslateButton(value: unknown): boolean {
  return JSON.stringify(asJson(value) ?? null).includes(`"custom_id":"${TRANSLATE_POST_ID}"`);
}

function isComponentsV2(flags: unknown): boolean {
  if (flags === undefined || flags === null) return false;
  try {
    return new MessageFlagsBitField(flags as BitFieldResolvable<MessageFlagsString, number>).has(MessageFlags.IsComponentsV2);
  } catch {
    return false;
  }
}

function translateButtonRow(): ActionRowBuilder<ButtonBuilder> {
  return new ActionRowBuilder<ButtonBuilder>().addComponents(
    new ButtonBuilder().setCustomId(TRANSLATE_POST_ID).setLabel(TRANSLATE_LABEL).setEmoji("🌐").setStyle(ButtonStyle.Secondary),
  );
}

interface PostPayload {
  components?: readonly unknown[] | null;
  flags?: unknown;
}

/**
 * Adds the shared "Translate" button under an automatic post (panels, storm pings, welcome messages). The post stays
 * as it is for everyone; the button shows the pressing member a private copy in their Discord language. The button is
 * left out when the post has no room for it under Discord's component or text limits, or already has one.
 */
function withTranslateButton<T extends PostPayload>(payload: T): T {
  const components = [...(payload.components ?? [])];
  if (hasTranslateButton(components)) return payload;
  const row = translateButtonRow();
  if (isComponentsV2(payload.flags)) {
    const json = asJson(components);
    if (countComponents(json) + 2 > DISCORD_LIMITS.componentCount) return payload;
    if (countDisplayableText(json) + TRANSLATE_LABEL.length > DISCORD_LIMITS.componentDisplayableText) return payload;
  } else if (components.length >= LEGACY_ROW_LIMIT) {
    return payload;
  }
  return { ...payload, components: [...components, row] };
}

interface MessageLike {
  content?: string | null;
  embeds?: readonly unknown[];
  components?: readonly unknown[];
}

/** The readable text of a posted message: content, embeds and Components V2 text, without buttons or menus. */
function postText(message: MessageLike): string[] {
  const blocks: string[] = [];
  if (message.content?.trim()) blocks.push(message.content);
  for (const embed of (asJson(message.embeds ?? []) as Array<Record<string, unknown>>)) {
    const lines: string[] = [];
    const author = (embed.author as { name?: string } | undefined)?.name;
    if (author) lines.push(`-# ${author}`);
    if (typeof embed.title === "string") lines.push(`### ${embed.title}`);
    if (typeof embed.description === "string") lines.push(embed.description);
    for (const field of (embed.fields as Array<{ name?: string; value?: string }> | undefined) ?? []) {
      if (field.name) lines.push(`**${field.name}**`);
      if (field.value) lines.push(field.value);
    }
    const footer = (embed.footer as { text?: string } | undefined)?.text;
    if (footer) lines.push(`-# ${footer}`);
    if (lines.length) blocks.push(lines.join("\n"));
  }
  const walk = (value: unknown): void => {
    if (Array.isArray(value)) { value.forEach(walk); return; }
    if (!value || typeof value !== "object") return;
    const component = value as Record<string, unknown>;
    if (component.type === ComponentType.TextDisplay && typeof component.content === "string" && component.content.trim()) {
      blocks.push(component.content);
      return;
    }
    for (const key of ["components", "accessory"]) if (key in component) walk(component[key]);
  };
  walk(asJson(message.components ?? []));
  return blocks;
}

/** Splits translated blocks into replies that each stay under Discord's display limit. */
function replyParts(blocks: readonly string[]): string[] {
  const parts: string[] = [];
  let current = "";
  for (const block of blocks) {
    const clipped = block.length > REPLY_TEXT_LIMIT ? `${block.slice(0, REPLY_TEXT_LIMIT - 1)}…` : block;
    if (current && current.length + clipped.length + 2 > REPLY_TEXT_LIMIT) {
      parts.push(current);
      current = "";
    }
    current = current ? `${current}\n\n${clipped}` : clipped;
  }
  if (current) parts.push(current);
  return parts.slice(0, MAX_REPLY_PARTS);
}

/** The pressing member's private copy of a post, in their language. */
function translatedPost(language: BotLanguage, message: MessageLike): string[] {
  return replyParts(postText(message).map((block) => translate(language, block)));
}

export { TRANSLATE_LABEL, TRANSLATE_POST_ID, postText, replyParts as replyPartsFor, translatedPost, withTranslateButton };
