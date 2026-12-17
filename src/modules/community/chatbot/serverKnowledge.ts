import type { LiveServerConfig, LiveServerSetting } from "../../../infrastructure/http/dashboard/DashboardServerConfigClient.js";
import type { RuleBookContent } from "../rules/rulesCatalog.js";
import type { KnowledgeEntry } from "./chatbotKnowledge.js";

/**
 * The chatbot's knowledge of this server's own rules and live settings (#83). Built from the same rule book as the rules
 * post (the dashboard's, or the built-in one) and the same live settings as the server information panel, so answers
 * quote the current text and follow a change on the dashboard without a release. Pure: `ChatbotService` reads the
 * sources and swaps these entries in when they change.
 *
 * Rule entries carry the exact rule text and its number ("Rule 8.2"), which is how staff cite rules. Setting entries
 * give the live value and the official default. Both rank above general game knowledge (see `SOURCE_WEIGHT`), so a
 * question about this server is answered from this server first.
 */

/** Settings per category summary; a longer category is split into several entries so none grows past Discord limits. */
const SETTINGS_PER_SUMMARY = 25;

/** Words that point a question at the server's rules rather than at the game. Not shown, only matched. */
const RULE_WORDS = "rule rules allowed allow forbidden banned ban punishment server policy";

function plain(text: string): string {
  return text.replace(/\s+/g, " ").trim();
}

/** One entry per rule, one per section, and one each for enforcement and zero-tolerance offences. */
export function ruleEntries(book: RuleBookContent): KnowledgeEntry[] {
  const entries: KnowledgeEntry[] = [];
  book.sections.forEach((section, sectionIndex) => {
    const number = sectionIndex + 1;
    const heading = plain(section.title);
    section.rules.forEach((rule, ruleIndex) => {
      const id = `${number}.${ruleIndex + 1}`;
      entries.push({
        id: `rule:${id}`,
        source: "rule",
        title: `Rule ${id}: ${heading}`,
        answer: `> ${plain(rule)}\n-# Rule ${id}, from the server rules (section ${number}, ${heading}).`,
        keywords: `${RULE_WORDS} rule${id.replace(".", "x")} ${heading}`,
      });
    });
    const list = section.rules.map((rule, ruleIndex) => `**${number}.${ruleIndex + 1}** ${plain(rule)}`).join("\n");
    entries.push({
      id: `rule-section:${number}`,
      source: "rule",
      title: `Server rules: ${heading}`,
      answer: [section.summary ? plain(section.summary) : "", list].filter(Boolean).join("\n").slice(0, 1_800),
      keywords: `${RULE_WORDS} section ${number}`,
      // A whole section repeats its rules' words, so it would outrank the one rule a question is about; it is meant for
      // "what are the PvP rules"-style questions, where no single rule fits well.
      weight: 1,
    });
  });
  if (book.enforcement.steps.length) {
    entries.push({
      id: "rule:enforcement",
      source: "rule",
      title: "What happens when someone breaks the rules",
      answer: [
        ...book.enforcement.steps.map((step, index) => `${index + 1}. **${plain(step.label)}**: ${plain(step.detail)}`),
        `-# Warnings expire after ${book.enforcement.warningExpiryDays} days.`,
      ].join("\n"),
      keywords: `${RULE_WORDS} warning warnings timeout penalty penalties enforcement strike strikes expire`,
    });
  }
  if (book.enforcement.zeroTolerance.length) {
    entries.push({
      id: "rule:zero-tolerance",
      source: "rule",
      title: "What gets an instant permanent ban",
      answer: book.enforcement.zeroTolerance.map((item) => `• ${plain(item)}`).join("\n"),
      keywords: `${RULE_WORDS} zero tolerance instant permanent ban cheating exploit`,
    });
  }
  return entries;
}

function settingLine(setting: LiveServerSetting): string {
  return setting.changed ? `**${setting.label}**: ${setting.value} (official default ${setting.defaultValue})` : `**${setting.label}**: ${setting.value}`;
}

/** One entry per live setting, plus per-category summaries of the settings this server changed from the default. */
export function settingEntries(config: Pick<LiveServerConfig, "server" | "gameplay"> | null): KnowledgeEntry[] {
  if (!config) return [];
  const all = [...(config.server ?? []), ...(config.gameplay ?? [])];
  const entries: KnowledgeEntry[] = all.map((setting) => ({
    id: `setting:${setting.id}`,
    source: "setting",
    title: `${setting.label} on this server`,
    answer: `${settingLine(setting)}\n-# Live server setting (${setting.category}).`,
    keywords: `server setting settings rate rates multiplier ${setting.category} ${setting.id.replace(/_/g, " ")}`,
  }));
  const changed = new Map<string, LiveServerSetting[]>();
  for (const setting of all) if (setting.changed) changed.set(setting.category, [...(changed.get(setting.category) ?? []), setting]);
  for (const [category, settings] of changed) {
    for (let start = 0; start < settings.length; start += SETTINGS_PER_SUMMARY) {
      const part = settings.slice(start, start + SETTINGS_PER_SUMMARY);
      entries.push({
        id: `setting-category:${category}:${start / SETTINGS_PER_SUMMARY}`,
        source: "setting",
        title: `${category} settings and rates on this server`,
        answer: `Changed from the official defaults:\n${part.map((setting) => `• ${settingLine(setting)}`).join("\n")}`,
        keywords: "server settings rates multipliers changed custom boosted",
      });
    }
  }
  return entries;
}

/** A key that changes whenever anything the entries show changes, so unchanged readings skip a rebuild. */
export function serverKnowledgeKey(book: RuleBookContent | null, revision: number | null, config: Pick<LiveServerConfig, "server" | "gameplay"> | null): string {
  const settings = config ? [...(config.server ?? []), ...(config.gameplay ?? [])].map((setting) => `${setting.id}=${setting.value}:${setting.defaultValue}`).join("|") : "none";
  const rules = !book ? "none" : revision !== null ? `rev:${revision}` : `built-in:${book.sections.map((section) => section.rules.length).join(",")}`;
  return `${rules}#${settings}`;
}
