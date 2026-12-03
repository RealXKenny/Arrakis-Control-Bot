/**
 * The bot's text in every language beyond English, German and French (those sit in `phrases/botPhraseRows.ts`),
 * one JSON file per language keyed by the English exactly as the code writes it. `{0}`, `{1}` stay as values.
 */
import type { TranslatedLanguage } from "../languages";
import type { PhraseCatalog } from "../phraseBook";
import es from "./es.json";
import it from "./it.json";
import ja from "./ja.json";
import ko from "./ko.json";
import pl from "./pl.json";
import ptBR from "./pt-BR.json";
import ru from "./ru.json";
import tr from "./tr.json";
import zhCN from "./zh-CN.json";
import zhTW from "./zh-TW.json";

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
