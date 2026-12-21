import type { BotLanguage, TranslatedLanguage } from "./languages.js";

/** One catalog row: the English text exactly as the bot writes it, then German and French. `{0}`, `{1}` mark values. */
type PhraseRow = readonly [en: string, de: string, fr: string];

/** One more language's text, keyed by the English exactly as the bot writes it (see `catalogs/<code>.json`). */
type PhraseCatalog = Readonly<Record<string, string>>;

type Translated = TranslatedLanguage;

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
    // A value never spans a " · " joint the template itself does not have: "Research **{0} / {1}**" must not swallow
    // "Research **1 / 2** · Stored vehicles **1**" whole, or the second part would stay English.
    return english.includes(" · ") ? "([\\s\\S]+?)" : "((?:(?! · )[\\s\\S])+?)";
  }).join("");
  // Dev note: Repeated or skipped placeholders would scramble values, so those rows stay exact-match only.
  if (new Set(order).size !== order.length || order.some((value) => value >= order.length)) return null;
  return new RegExp(`^${source}$`);
}

/** A catalog, or a function that reads it when its language is first used (see `catalogs/index.ts`). */
type CatalogSource = PhraseCatalog | (() => PhraseCatalog);

/** One language's compiled phrases: exact lines, and templates longest-wording first. */
interface Lexicon {
  readonly exact: Map<string, string>;
  readonly templates: Array<{ readonly pattern: RegExp; readonly wording: string }>;
}

/**
 * Translates bot text by its English wording, line by line. Unknown text stays English, so a missing row only means
 * that line is shown in English. Mentions, timestamps, numbers and names travel through `{n}` values unchanged.
 *
 * Each language is compiled the first time text is translated into it (#61), and only then is its catalog read. A
 * server whose members use English and German never parses or holds the other ten catalogs. Before #61 every
 * catalog was imported and compiled when the bot started, about 5 MB of heap and 20 MB of resident memory.
 *
 * Template order matches the earlier all-languages book: longest fixed wording first, ties in the order the English
 * first appears in the rows (`order`), so a language gives the same translation whether or not others are loaded.
 */
class PhraseBook {
  private readonly lexicons = new Map<Translated, Lexicon>();
  private readonly cache = new Map<Translated, Map<string, string>>();
  /** Where each English line (and its undecorated core) first appears in the rows: the tie-break for templates. */
  private readonly order = new Map<string, number>();

  public constructor(private readonly rows: readonly PhraseRow[], private readonly catalogs: Readonly<Partial<Record<Translated, CatalogSource>>> = {}) {
    for (const [en] of rows) {
      for (const line of [...en.split("\n"), en]) {
        if (!this.order.has(line)) this.order.set(line, this.order.size);
        const { core } = decompose(line);
        if (!this.order.has(core)) this.order.set(core, this.order.size);
      }
    }
  }

  /** The languages compiled so far (for tests and memory checks). */
  public get loadedLanguages(): Translated[] {
    return [...this.lexicons.keys()];
  }

  private lexicon(language: Translated): Lexicon {
    const existing = this.lexicons.get(language);
    if (existing) return existing;
    const exact = new Map<string, string>();
    const templates = new Map<string, { pattern: RegExp; wording: string; weight: number; rank: number }>();
    const pairs: Array<readonly [string, string]> = [];
    if (language === "de" || language === "fr") for (const [en, de, fr] of this.rows) pairs.push([en, language === "de" ? de : fr]);
    const source = this.catalogs[language];
    const catalog = typeof source === "function" ? source() : source;
    for (const [en, translated] of Object.entries(catalog ?? {})) pairs.push([en, translated]);
    for (const [en, translated] of pairs) {
      if (!translated?.trim()) continue;
      const enLines = en.split("\n");
      const lines = translated.split("\n");
      const linePairs = enLines.length === lines.length
        ? enLines.map((line, index) => [line, lines[index]!] as const)
        : [[en, translated] as const];
      for (const [enLine, line] of linePairs) {
        this.add(enLine, line, exact, templates);
        const enParts = decompose(enLine);
        if (enParts.core !== enLine) this.add(enParts.core, decompose(line).core, exact, templates);
      }
    }
    const lexicon: Lexicon = {
      exact,
      templates: [...templates.values()].sort((left, right) => right.weight - left.weight || left.rank - right.rank).map(({ pattern, wording }) => ({ pattern, wording })),
    };
    this.lexicons.set(language, lexicon);
    return lexicon;
  }

  public translate(language: BotLanguage, text: string): string {
    if (language === "en" || !text || !/[A-Za-z]/.test(text)) return text;
    let cache = this.cache.get(language);
    if (!cache) this.cache.set(language, cache = new Map());
    const cached = cache.get(text);
    if (cached !== undefined) return cached;
    const result = text.split("\n").map((line) => this.translateLine(language, line)).join("\n");
    if (cache.size >= CACHE_LIMIT) cache.clear();
    cache.set(text, result);
    return result;
  }

  private add(en: string, translated: string, exact: Map<string, string>, templates: Map<string, { pattern: RegExp; wording: string; weight: number; rank: number }>): void {
    if (!en.trim() || !/[A-Za-z]/.test(en)) return;
    if (!HAS_PLACEHOLDER.test(en)) {
      if (!exact.has(en)) exact.set(en, translated);
      return;
    }
    if (!isUsefulTemplate(en) || templates.has(en)) return;
    const pattern = compileTemplate(en);
    if (!pattern) return;
    templates.set(en, { pattern, wording: translated, weight: en.replace(PLACEHOLDER, "").length, rank: this.order.get(en) ?? this.order.size + templates.size });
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
    const { exact, templates } = this.lexicon(language);
    const known = exact.get(text);
    if (known !== undefined) return known;
    for (const template of templates) {
      const match = template.pattern.exec(text);
      if (!match) continue;
      const values = match.slice(1).map((value) => this.translateValue(language, value, depth + 1));
      return template.wording.replace(PLACEHOLDER, (_, index: string) => values[Number(index)] ?? "");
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

export { PhraseBook, decompose, type CatalogSource, type PhraseCatalog, type PhraseRow };
