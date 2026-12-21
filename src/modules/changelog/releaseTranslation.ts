import type { TranslatedRelease } from "../../infrastructure/http/dashboard/DashboardChangelogClient.js";
import { translate } from "../../shared/i18n/botPhrases.js";
import type { BotLanguage } from "../../shared/i18n/languages.js";
import type { ChangelogProject } from "./changelogProjects.js";

/** Each private reply stays under Discord's 4,000-character text limit, with room for the notice line. */
const REPLY_TEXT_LIMIT = 3_700;
/** Most private replies one press sends; longer notes end with a pointer to the dashboard. */
const MAX_REPLY_PARTS = 8;

const NOT_TRANSLATED = "This release has no translation in your language yet, so it is shown in English.";
const AI_TRANSLATED = "Translated by the bot's AI model, so some wording may be off.";
const SHORTENED = "Shortened for Discord: the full notes are on the dashboard.";

/** Icons by the English section title, matching the release posts. */
const SECTION_ICONS: Readonly<Record<string, string>> = Object.freeze({
  added: "✨", new: "✨", features: "✨", "new features": "✨", changed: "🔧", improved: "🔧", improvements: "🔧", updated: "🔧",
  fixed: "🐛", fixes: "🐛", removed: "🗑️", deprecated: "⚠️", security: "🔒", performance: "⚡", upgrading: "📌", "upgrade notes": "📌",
});

type Sections = TranslatedRelease["sections"];

/** Translates English release notes text the dashboard has no translation for, such as the bot's own AI model. */
interface ReleaseTextTranslator {
  /** The notes in `language`, section by section and item by item, or null when it can't translate them now. */
  translateSections(language: BotLanguage, sections: Sections, signal?: AbortSignal): Promise<Sections | null>;
}

interface TranslatedReleaseView {
  /** The private replies, in order. */
  parts: string[];
  /** Where the notes came from: the dashboard's translation, the bot's AI model, or English. */
  source: "dashboard" | "ai" | "english";
}

function sectionHeading(translatedTitle: string, englishTitle: string | undefined): string {
  const icon = SECTION_ICONS[(englishTitle ?? translatedTitle).trim().toLowerCase()];
  return `### ${icon ? `${icon} ` : ""}${translatedTitle}`;
}

/** Splits markdown on line boundaries into parts that each fit one reply; an overlong line is cut. */
function splitParts(lines: readonly string[]): { parts: string[]; shortened: boolean } {
  const parts: string[] = [];
  let current = "";
  for (const raw of lines) {
    const line = raw.length > REPLY_TEXT_LIMIT ? `${raw.slice(0, REPLY_TEXT_LIMIT - 1)}…` : raw;
    if (current && current.length + line.length + 1 > REPLY_TEXT_LIMIT) {
      parts.push(current.trimEnd());
      current = "";
    }
    if (!current && !line.trim()) continue;
    current += `${line}\n`;
  }
  if (current.trim()) parts.push(current.trimEnd());
  return parts.length > MAX_REPLY_PARTS ? { parts: parts.slice(0, MAX_REPLY_PARTS), shortened: true } : { parts, shortened: false };
}

/**
 * The private copy of a release a member sees after pressing Translate on a release post or its notes: the heading,
 * every section with its items, and a small line saying where the translation came from. The dashboard's own
 * translation comes first; without one the optional `fallback` (the bot's AI model) translates the English notes;
 * failing that, the English notes are shown with a line saying so.
 */
async function translatedReleaseView(input: {
  project: ChangelogProject;
  release: TranslatedRelease;
  language: BotLanguage;
  url: string;
  fallback?: ReleaseTextTranslator;
}): Promise<TranslatedReleaseView> {
  const { project, release, language } = input;
  let sections = release.sections;
  let source: TranslatedReleaseView["source"] = release.language === language ? "dashboard" : "english";
  if (source === "english" && input.fallback) {
    const translated = await input.fallback.translateSections(language, release.englishSections).catch(() => null);
    if (translated?.length) {
      sections = translated;
      source = "ai";
    }
  }
  const lines = [`## Arrakis Control ${project.name} v${release.version}`, ""];
  sections.forEach((section, index) => {
    const english = sections === release.englishSections ? section.title : release.englishSections[index]?.title;
    lines.push(sectionHeading(source === "english" ? translate(language, section.title) : section.title, english));
    lines.push(...section.items.map((item) => `- ${item}`), "");
  });
  const { parts, shortened } = splitParts(lines);
  const notes = [
    source === "english" ? NOT_TRANSLATED : source === "ai" ? AI_TRANSLATED : undefined,
    shortened ? `${SHORTENED} ${input.url}` : undefined,
  ].filter((note): note is string => Boolean(note));
  if (notes.length && parts.length) {
    const footer = notes.map((note) => `-# ${note.startsWith(SHORTENED) ? `${translate(language, SHORTENED)} ${input.url}` : translate(language, note)}`).join("\n");
    parts[parts.length - 1] = `${parts[parts.length - 1]}\n\n${footer}`;
  }
  return { parts, source };
}

export { AI_TRANSLATED, NOT_TRANSLATED, translatedReleaseView, type ReleaseTextTranslator, type TranslatedReleaseView };
