import type { GenerateOptions, ModelRequest } from "../../infrastructure/ai/LocalLanguageModel.js";
import type { BotLanguage } from "../../shared/i18n/languages.js";
import type { ReleaseTextTranslator } from "./releaseTranslation.js";

/** What the translator needs from the chatbot's model. */
interface TranslationModel {
  readonly ready: boolean;
  generate(request: ModelRequest, options?: GenerateOptions): Promise<string | null>;
}

type Sections = { title: string; items: string[] }[];

const LANGUAGE_NAMES: Readonly<Record<BotLanguage, string>> = {
  en: "English", de: "German (informal du)", es: "Spanish", fr: "French (formal vous)", it: "Italian", ja: "Japanese", ko: "Korean",
  pl: "Polish", "pt-BR": "Brazilian Portuguese", ru: "Russian", tr: "Turkish", "zh-CN": "Simplified Chinese", "zh-TW": "Traditional Chinese",
};

/** One section is one request: its heading and bullets, so the model keeps the list shape. */
const SECTION_TIMEOUT_MS = 240_000;
/** All sections of one press together; Discord keeps a deferred reply open for 15 minutes. */
const RELEASE_DEADLINE_MS = 12 * 60_000;
const MAX_TOKENS = 2_048;
const MAX_CACHED = 400;

function system(language: BotLanguage): string {
  return [
    `Translate Discord release notes from English into ${LANGUAGE_NAMES[language]}.`,
    "Keep the exact Markdown shape: the first line is the section heading starting with ###, then one line per bullet starting with \"- \".",
    "Keep the same number of bullets, in the same order.",
    "Do not translate anything inside `backticks`, command names such as /changelog, setting names in CAPITALS, URLs, product names (Arrakis Control, Dune, Discord, Solari, Solaris, CHOAM) or emoji.",
    "Answer with the translation only, no notes.",
  ].join(" ");
}

function sectionMarkdown(section: Sections[number]): string {
  return [`### ${section.title}`, ...section.items.map((item) => `- ${item.replace(/\s*\n\s*/g, " ")}`)].join("\n");
}

/** Reads the model's answer back into a section; null when the bullets don't line up with the English ones. */
function parseSection(answer: string, english: Sections[number]): Sections[number] | null {
  const lines = answer.split("\n").map((line) => line.trim()).filter(Boolean);
  const heading = lines.find((line) => line.startsWith("#"))?.replace(/^#+\s*/, "").trim();
  const items = lines.filter((line) => /^[-*•]\s+/.test(line)).map((line) => line.replace(/^[-*•]\s+/, "").trim()).filter(Boolean);
  if (items.length !== english.items.length) return null;
  return { title: heading || english.title, items };
}

/**
 * Release notes the dashboard has no translation for, translated by the chatbot's own model (CHATBOT_AI), on the
 * bot's CPU. Sections are translated one at a time and kept in memory, so the next member asking for the same
 * release in the same language gets it at once. Returns null when the model is off or busy, or when any section
 * can't be translated cleanly, so the member sees the English notes instead of a half-translated release.
 */
class AiReleaseTranslator implements ReleaseTextTranslator {
  private readonly cache = new Map<string, Promise<Sections[number] | null>>();

  public constructor(private readonly model: TranslationModel, private readonly now: () => number = Date.now) {}

  public async translateSections(language: BotLanguage, sections: Sections): Promise<Sections | null> {
    if (language === "en" || !this.model.ready || !sections.length) return null;
    const deadline = this.now() + RELEASE_DEADLINE_MS;
    const translated: Sections = [];
    for (const section of sections) {
      const left = deadline - this.now();
      if (left <= 0) return null;
      const result = await this.section(language, section, Math.min(left, SECTION_TIMEOUT_MS));
      if (!result) return null;
      translated.push(result);
    }
    return translated;
  }

  private section(language: BotLanguage, section: Sections[number], timeoutMs: number): Promise<Sections[number] | null> {
    const markdown = sectionMarkdown(section);
    const key = `${language}\n${markdown}`;
    const cached = this.cache.get(key);
    if (cached) return cached;
    const pending = this.model
      .generate({ system: system(language), history: [], message: markdown }, { maxTokens: MAX_TOKENS, timeoutMs, maxLength: 12_000, temperature: 0.2 })
      .then((answer) => (answer ? parseSection(answer, section) : null))
      .catch(() => null);
    this.cache.set(key, pending);
    // Only good translations stay; a busy or failed answer is tried again on the next press.
    void pending.then((result) => {
      if (!result) this.cache.delete(key);
      else if (this.cache.size > MAX_CACHED) this.cache.delete(this.cache.keys().next().value!);
    });
    return pending;
  }
}

export { AiReleaseTranslator, LANGUAGE_NAMES, parseSection, type TranslationModel };
