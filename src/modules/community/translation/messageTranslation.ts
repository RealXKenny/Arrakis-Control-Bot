import { ButtonStyle, ComponentType, type APIActionRowComponent, type APIButtonComponent, type APIMessageTopLevelComponent } from "discord.js";

import { postText, replyPartsFor } from "../../../shared/discord/translateButton.js";
import { translate } from "../../../shared/i18n/botPhrases.js";
import { DISCORD_LOCALES, type BotLanguage } from "../../../shared/i18n/languages.js";
import type { AiMessageTranslator } from "./aiMessageTranslator.js";

/** The "Apps" entry on every message. Discord shows it by name only, so the name is what gets translated. */
const TRANSLATE_MESSAGE_COMMAND = "Translate";
const COMMAND_NAMES: Readonly<Record<keyof typeof DISCORD_LOCALES, string>> = {
  de: "Übersetzen", es: "Traducir", fr: "Traduire", it: "Traduci", ja: "翻訳", ko: "번역", pl: "Przetłumacz", "pt-BR": "Traduzir",
  ru: "Перевести", tr: "Çevir", "zh-CN": "翻译", "zh-TW": "翻譯",
};

/** `name_localizations` for the command, one entry per Discord locale the bot speaks. */
function translateCommandNames(): Record<string, string> {
  const result: Record<string, string> = {};
  for (const [language, locales] of Object.entries(DISCORD_LOCALES)) {
    for (const locale of locales) result[locale] = COMMAND_NAMES[language as keyof typeof DISCORD_LOCALES];
  }
  return result;
}

/** Discord's language codes for Google Translate's `tl` parameter. */
const GOOGLE_CODES: Readonly<Record<BotLanguage, string>> = {
  en: "en", de: "de", es: "es", fr: "fr", it: "it", ja: "ja", ko: "ko", pl: "pl", "pt-BR": "pt", ru: "ru", tr: "tr", "zh-CN": "zh-CN", "zh-TW": "zh-TW",
};
/** Discord rejects link buttons with a longer URL. */
const MAX_LINK_URL = 512;

const NO_TEXT = "This message has no text to translate.";
const AI_OFF = "Translating members' messages needs the bot's AI model (CHATBOT_AI), which is off on this server.";
const AI_BUSY = "The bot's AI model is busy or still starting, so this message can't be translated right now. Please try again in a minute.";
const ALREADY_ENGLISH = "This message is already in English.";
const CATALOG_NOTICE = "Translated automatically. Text without a translation stays in English.";
const AI_NOTICE = "Translated by the bot's AI model, so some wording may be off.";
const OPEN_GOOGLE = "Open in Google Translate";

interface MessageLike {
  author?: { id: string } | null;
  content?: string | null;
  embeds?: readonly unknown[];
  components?: readonly unknown[];
}

type Reply = { components: APIMessageTopLevelComponent[] };

function text(content: string): APIMessageTopLevelComponent {
  return { type: ComponentType.TextDisplay, content };
}

/** A link that opens the message in Google Translate, for when the bot can't translate it itself; null when too long. */
function googleTranslateRow(language: BotLanguage, source: string): APIActionRowComponent<APIButtonComponent> | null {
  const url = `https://translate.google.com/?sl=auto&tl=${GOOGLE_CODES[language]}&op=translate&text=${encodeURIComponent(source)}`;
  if (url.length > MAX_LINK_URL) return null;
  return { type: ComponentType.ActionRow, components: [{ type: ComponentType.Button, style: ButtonStyle.Link, label: translate(language, OPEN_GOOGLE), url }] };
}

function notice(language: BotLanguage, message: string, source: string): Reply[] {
  const row = googleTranslateRow(language, source);
  return [{ components: [text(translate(language, message)), ...(row ? [row] : [])] }];
}

/** The translation as private replies, the notice line on the last one. Text is translated here already. */
function asReplies(parts: readonly string[], language: BotLanguage, notice: string): Reply[] {
  const footer = `-# ${translate(language, notice)}`;
  return parts.map((part, index) => ({ components: [text(index === parts.length - 1 ? `${part}\n\n${footer}` : part)] }));
}

/**
 * A member's private translation of another member's message, in the clicker's Discord language. The bot's own
 * posts come from its phrase catalog (word for word, at no cost), like the Translate button on its panels; anything
 * else goes to the chatbot's AI model. The catalog is never used on members' messages: its patterns would translate
 * only the bits that look like bot text. Without the model, the member gets a Google Translate link instead.
 */
async function translateMessage(language: BotLanguage, message: MessageLike, translator: AiMessageTranslator | undefined, botUserId?: string): Promise<Reply[]> {
  const blocks = postText(message);
  const source = blocks.join("\n\n").trim();
  if (!source) return [{ components: [text(translate(language, NO_TEXT))] }];
  if (language !== "en" && botUserId && message.author?.id === botUserId) {
    const fromCatalog = blocks.map((block) => translate(language, block));
    if (fromCatalog.some((block, index) => block !== blocks[index]) || !translator) return asReplies(replyPartsFor(fromCatalog), language, CATALOG_NOTICE);
  }
  if (!translator) return notice(language, AI_OFF, source);
  const translated = await translator.translate(language, source);
  if (!translated) return notice(language, AI_BUSY, source);
  if (language === "en" && translated.trim() === source) return [{ components: [text(ALREADY_ENGLISH)] }];
  return asReplies(replyPartsFor(translated.split(/\n{2,}/)), language, AI_NOTICE);
}

export { TRANSLATE_MESSAGE_COMMAND, googleTranslateRow, translateCommandNames, translateMessage, type Reply };
