/**
 * The bot's text in every language beyond English, German and French (those sit in `phrases/botPhraseRows.ts`),
 * one JSON file per language keyed by the English exactly as the code writes it. `{0}`, `{1}` stay as values.
 */
import type { TranslatedLanguage } from "../languages.js";
import type { PhraseCatalog } from "../phraseBook.js";
import es from "./es.json" with { type: "json" };
import it from "./it.json" with { type: "json" };
import ja from "./ja.json" with { type: "json" };
import ko from "./ko.json" with { type: "json" };
import pl from "./pl.json" with { type: "json" };
import ptBR from "./pt-BR.json" with { type: "json" };
import ru from "./ru.json" with { type: "json" };
import tr from "./tr.json" with { type: "json" };
import zhCN from "./zh-CN.json" with { type: "json" };
import zhTW from "./zh-TW.json" with { type: "json" };

const BOT_CATALOGS: Readonly<Record<Exclude<TranslatedLanguage, "de" | "fr">, PhraseCatalog>> = {
  es,
  it,
  ja,
  ko,
  pl,
  "pt-BR": ptBR,
  ru,
  tr,
  "zh-CN": zhCN,
  "zh-TW": zhTW,
};

export { BOT_CATALOGS };
