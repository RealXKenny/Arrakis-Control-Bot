import type { BotLanguage } from "./languages";

/** One catalog row: the English text exactly as the bot writes it, then German and French. `{0}`, `{1}` mark values. */
type PhraseRow = readonly [en: string, de: string, fr: string];

type Translated = Exclude<BotLanguage, "en">;
type Translations = Readonly<Record<Translated, string>>;

interface Template {
  readonly pattern: RegExp;
  readonly translations: Translations;
}

const PLACEHOLDER = /\{(\d)\}/g;
const HAS_PLACEHOLDER = /\{\d\}/;
// Markdown line starts kept as they are: headings, subtext, quotes, bullets and numbered items.
const LINE_PREFIX = /^(\s*(?:#{1,3} |-# |> |>>> |[-*•] |\d+\. )?)/;
// Leading pictographs (with variation selectors and joiners) are decoration, not text.
const LEADING_EMOJI = /^((?:[\p{Extended_Pictographic}\u{1F1E6}-\u{1F1FF}][️‍\p{Extended_Pictographic}]*\s*)+)/u;
const WRAPPERS = ["**", "__", "*", "_", "`"] as const;
const SEPARATORS = [" · ", " — ", " | ", " • "] as const;
const SENTENCE_BREAK = /(?<=[.!?])\s+(?=[^\s])/;
const CACHE_LIMIT = 4_000;

interface Parts {
  readonly prefix: string;
  readonly core: string;
  readonly suffix: string;
}

/** Splits a line into markdown/emoji decoration and the words that carry meaning. */
function decompose(line: string): Parts {
  let prefix = LINE_PREFIX.exec(line)?.[1] ?? "";
  let rest = line.slice(prefix.length);
  const emoji = LEADING_EMOJI.exec(rest)?.[1];
  if (emoji) {
    prefix += emoji;
    rest = rest.slice(emoji.length);
  }
  const trailing = /\s*$/.exec(rest)?.[0] ?? "";
  rest = rest.slice(0, rest.length - trailing.length);
  let suffix = trailing;
  for (const wrapper of WRAPPERS) {
    if (rest.length > wrapper.length * 2 && rest.startsWith(wrapper) && rest.endsWith(wrapper) && !rest.slice(wrapper.length, -wrapper.length).includes(wrapper)) {
      prefix += wrapper;
      suffix = wrapper + suffix;
      rest = rest.slice(wrapper.length, -wrapper.length);
      break;
    }
  }
  return { prefix, core: rest, suffix };
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/** A template needs real words around its values, or it would match (and rewrite) almost anything. */
function isUsefulTemplate(english: string): boolean {
  return /[A-Za-z]{3}/.test(english.replace(PLACEHOLDER, ""));
}

function compileTemplate(english: string): RegExp | null {
  const order: number[] = [];
  const source = english.split(PLACEHOLDER).map((piece, index) => {
    if (index % 2 === 0) return escapeRegExp(piece);
    order.push(Number(piece));
    return "([\\s\\S]+?)";
  }).join("");
  // Dev note: Repeated or skipped placeholders would scramble values, so those rows stay exact-match only.
  if (new Set(order).size !== order.length || order.some((value) => value >= order.length)) return null;
  return new RegExp(`^${source}$`);
}

/**
 * Translates bot text by its English wording, line by line. Unknown text stays English, so a missing row only means
 * that line is shown in English. Mentions, timestamps, numbers and names travel through `{n}` values unchanged.
 */
class PhraseBook {
  private readonly exact = new Map<string, Translations>();
  private readonly templates: Template[] = [];
  private readonly cache: Record<Translated, Map<string, string>> = { de: new Map(), fr: new Map() };

  public constructor(rows: readonly PhraseRow[]) {
    const templates: Array<Template & { weight: number }> = [];
    for (const [en, de, fr] of rows) {
      const enLines = en.split("\n");
      const deLines = de.split("\n");
      const frLines = fr.split("\n");
      const pairs = enLines.length === deLines.length && enLines.length === frLines.length
        ? enLines.map((line, index) => [line, deLines[index]!, frLines[index]!] as const)
        : [[en, de, fr] as const];
      for (const [enLine, deLine, frLine] of pairs) {
        this.add(enLine, deLine, frLine, templates);
        const enParts = decompose(enLine);
        if (enParts.core !== enLine) this.add(enParts.core, decompose(deLine).core, decompose(frLine).core, templates);
      }
    }
    templates.sort((left, right) => right.weight - left.weight);
    this.templates.push(...templates);
  }

  public get size(): number {
    return this.exact.size;
  }

  public has(english: string): boolean {
    return this.exact.has(english);
  }

  public translate(language: BotLanguage, text: string): string {
    if (language === "en" || !text || !/[A-Za-z]/.test(text)) return text;
    const cache = this.cache[language];
    const cached = cache.get(text);
    if (cached !== undefined) return cached;
    const result = text.split("\n").map((line) => this.translateLine(language, line)).join("\n");
    if (cache.size >= CACHE_LIMIT) cache.clear();
    cache.set(text, result);
    return result;
  }

  private add(en: string, de: string, fr: string, templates: Array<Template & { weight: number }>): void {
    if (!en.trim() || !/[A-Za-z]/.test(en)) return;
    const translations = { de, fr };
    if (!HAS_PLACEHOLDER.test(en)) {
      if (!this.exact.has(en)) this.exact.set(en, translations);
      return;
    }
    if (!isUsefulTemplate(en)) return;
    const pattern = compileTemplate(en);
    if (pattern) templates.push({ pattern, translations, weight: en.replace(PLACEHOLDER, "").length });
  }

  private translateLine(language: Translated, line: string): string {
    if (!/[A-Za-z]/.test(line)) return line;
    const whole = this.translatePhrase(language, line, 0);
    if (whole !== null) return whole;
    const parts = decompose(line);
    if (!parts.core) return line;
    const core = this.translatePhrase(language, parts.core, 0) ?? this.translatePieces(language, parts.core, 0);
    return core === null ? line : `${parts.prefix}${core}${parts.suffix}`;
  }

  /** Exact text or a template. Returns null when nothing in the catalog fits. */
  private translatePhrase(language: Translated, text: string, depth: number): string | null {
    const exact = this.exact.get(text);
    if (exact) return exact[language];
    for (const template of this.templates) {
      const match = template.pattern.exec(text);
      if (!match) continue;
      const values = match.slice(1).map((value) => this.translateValue(language, value, depth + 1));
      return template.translations[language].replace(PLACEHOLDER, (_, index: string) => values[Number(index)] ?? "");
    }
    return null;
  }

  /** Values inside a template may be phrases themselves (such as "is active"); anything else is kept as written. */
  private translateValue(language: Translated, value: string, depth: number): string {
    if (depth > 3 || !/[A-Za-z]{2}/.test(value)) return value;
    const parts = decompose(value);
    const core = parts.core ? this.translatePhrase(language, parts.core, depth) : null;
    return core === null ? value : `${parts.prefix}${core}${parts.suffix}`;
  }

  /** Lines that join several catalog phrases: split at separators, then at sentence ends. */
  private translatePieces(language: Translated, text: string, depth: number): string | null {
    if (depth > 3) return null;
    for (const separator of SEPARATORS) {
      if (!text.includes(separator)) continue;
      const pieces = text.split(separator);
      const translated = pieces.map((piece) => this.translatePiece(language, piece, depth + 1));
      if (translated.some((piece, index) => piece !== pieces[index])) return translated.join(separator);
    }
    const sentences = text.split(SENTENCE_BREAK);
    if (sentences.length > 1) {
      const translated = sentences.map((sentence) => this.translatePiece(language, sentence, depth + 1));
      if (translated.some((sentence, index) => sentence !== sentences[index])) return translated.join(" ");
    }
    return null;
  }

  private translatePiece(language: Translated, piece: string, depth: number): string {
    const parts = decompose(piece);
    if (!parts.core) return piece;
    const core = this.translatePhrase(language, parts.core, depth) ?? this.translatePieces(language, parts.core, depth);
    return core === null ? piece : `${parts.prefix}${core}${parts.suffix}`;
  }
}

export { PhraseBook, decompose, type PhraseRow };
