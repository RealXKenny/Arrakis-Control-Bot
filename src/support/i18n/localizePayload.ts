import { translate } from "../../shared/i18n/botPhrases.js";
import type { BotLanguage } from "../../shared/i18n/languages.js";

/** Discord's limits that translated (usually longer) text must still respect. */
const CONTENT_LIMIT = 2_000;
const COMPONENT_TEXT_LIMIT = 4_000;

// Keys whose string values are shown to people. Identifiers (custom_id, url, value, emoji) are never touched.
const TEXT_KEYS = new Set(["content", "label", "placeholder", "title", "description", "text"]);

type Json = unknown;

interface Encodable {
  toJSON(): unknown;
}

function isEncodable(value: unknown): value is Encodable {
  return typeof value === "object" && value !== null && typeof (value as Partial<Encodable>).toJSON === "function";
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return false;
  const prototype = Object.getPrototypeOf(value) as unknown;
  return prototype === Object.prototype || prototype === null;
}

interface Walk {
  readonly language: BotLanguage;
  length: number;
}

function walk(value: Json, state: Walk, parentKey?: string): Json {
  if (Array.isArray(value)) return value.map((entry) => walk(entry, state, parentKey));
  const plain = isEncodable(value) && !isPlainObject(value) ? value.toJSON() : value;
  if (!isPlainObject(plain)) return plain;
  const result: Record<string, unknown> = {};
  for (const [key, entry] of Object.entries(plain)) {
    // Embed fields show both name and value; elsewhere `name`/`value` are identifiers or user names.
    const shown = TEXT_KEYS.has(key) || (parentKey === "fields" && (key === "name" || key === "value"));
    if (shown && typeof entry === "string") {
      const translated = translate(state.language, entry);
      state.length += translated.length;
      result[key] = translated;
    } else if (typeof entry === "object" && entry !== null) {
      result[key] = walk(entry, state, key);
    } else {
      result[key] = entry;
    }
  }
  return result;
}

/** Translates components, embeds or a modal; falls back to the English original if the translation would not fit. */
function localizeTree<T>(language: BotLanguage, value: T): T {
  try {
    const state: Walk = { language, length: 0 };
    const translated = walk(value, state);
    return state.length > COMPONENT_TEXT_LIMIT ? value : translated as T;
  } catch {
    // Dev note: A builder that refuses to serialize keeps its English words; the reply matters more than the accent.
    return value;
  }
}

function localizeContent(language: BotLanguage, content: string): string {
  const translated = translate(language, content);
  return translated.length > CONTENT_LIMIT && content.length <= CONTENT_LIMIT ? content : translated;
}

/**
 * Translates a reply, edit, follow-up or update payload. Only plain objects and strings are changed; anything else
 * (a prepared MessagePayload) is passed through untouched. Files, flags and mentions settings are kept as they are.
 */
function localizeMessagePayload<T>(language: BotLanguage, payload: T): T {
  if (language === "en") return payload;
  if (typeof payload === "string") return localizeContent(language, payload) as T;
  if (!isPlainObject(payload)) return payload;
  const result: Record<string, unknown> = { ...payload };
  if (typeof result.content === "string") result.content = localizeContent(language, result.content);
  if (Array.isArray(result.embeds)) result.embeds = localizeTree(language, result.embeds);
  if (Array.isArray(result.components)) result.components = localizeTree(language, result.components);
  return result as T;
}

/** Translates a modal (builder or JSON) shown with `showModal`. */
function localizeModal<T>(language: BotLanguage, modal: T): T {
  return language === "en" ? modal : localizeTree(language, modal);
}

/** Translates autocomplete choice names; values stay the identifiers the command expects. */
function localizeChoices<T extends { name: string }>(language: BotLanguage, choices: readonly T[]): T[] {
  if (language === "en") return [...choices];
  return choices.map((choice) => {
    const name = translate(language, choice.name);
    return { ...choice, name: name.length > 100 ? choice.name : name };
  });
}

export { localizeChoices, localizeMessagePayload, localizeModal };
