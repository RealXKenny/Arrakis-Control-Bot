import { createHash } from "node:crypto";

import type { Guide } from "../guides/guideLibrary.js";
import type { GuideTopic } from "../../../infrastructure/config/guides.js";
import { normalizeTimeZone, parseClock } from "../../moderation/slowmode-schedule/slowmodeSchedulePolicy.js";
import { translate } from "../../../shared/i18n/botPhrases.js";
import type { BotLanguage } from "../../../shared/i18n/languages.js";

/**
 * Daily game tip (#110, April 2027 roadmap): pure parts.
 *
 * Tips come from the bot's own written game guides (`data/forum-guides`), so they are reviewed text that matches the
 * guide forums, never AI output. A tip is one list item that opens with a bold lead and reads as a full sentence, for
 * example `3. **Storms give about two minutes of warning.** Get indoors, ...`. Only the `game-tips` and `resources`
 * guides are used: the other topics are step-by-step guides whose list items make no sense on their own.
 */

/** Guide topics tips are drawn from. */
const TIP_TOPICS: readonly GuideTopic[] = ["game-tips", "resources"];
/** A tip is not posted again within this many days (the roadmap's acceptance rule). */
const NO_REPEAT_DAYS = 60;
/** Shorter items are labels ("**Chusuk** — Cultured"), longer ones are paragraphs, not tips. */
const MIN_TIP_LENGTH = 70;
const MAX_TIP_LENGTH = 450;

interface DailyTip {
  /** Stable id: topic, guide slug and a hash of the tip's text, so editing a tip makes it a new one. */
  id: string;
  topic: GuideTopic;
  slug: string;
  guideTitle: string;
  /** The tip as written in the guide (Markdown, without the list marker). */
  text: string;
}

interface DailyTipConfig {
  channelId: string;
  /** Minutes after local midnight to post at. */
  minute: number;
  timeZone: string;
}

/** Markdown without bold markers and with links reduced to their text: the length and sentence checks use this. */
function plainText(markdown: string): string {
  return markdown.replace(/\*\*/g, "").replace(/\[([^\]]+)\]\([^)]+\)/g, "$1").trim();
}

/** Every tip in the given guides, in guide and file order. Duplicates (the same text twice) are kept once. */
function extractTips(guides: readonly Guide[]): DailyTip[] {
  const tips = new Map<string, DailyTip>();
  for (const guide of guides) {
    if (!TIP_TOPICS.includes(guide.topic)) continue;
    for (const line of guide.body.split(/\r?\n/)) {
      const item = /^(?:\d+\.|-) (\*\*[^*]+\*\*.*)$/.exec(line.trimEnd());
      if (!item) continue;
      const text = item[1]!;
      const plain = plainText(text);
      if (plain.length < MIN_TIP_LENGTH || plain.length > MAX_TIP_LENGTH || !/[.!?]$/.test(plain)) continue;
      const id = `${guide.topic}/${guide.slug}#${createHash("sha256").update(plain).digest("hex").slice(0, 12)}`;
      if (!tips.has(id)) tips.set(id, { id, topic: guide.topic, slug: guide.slug, guideTitle: guide.title, text });
    }
  }
  return [...tips.values()];
}

/**
 * The tip to post. Tips posted within the last 60 days are skipped; among the rest one is picked at random
 * (`random` in [0, 1)). If every tip was posted in the last 60 days (fewer than 60 tips), the one posted longest ago
 * is used, so the post never stops. Null only when there are no tips at all.
 */
function chooseTip(tips: readonly DailyTip[], recent: ReadonlyMap<string, Date>, now: Date, random: () => number = Math.random): DailyTip | null {
  if (!tips.length) return null;
  const cutoff = now.getTime() - NO_REPEAT_DAYS * 86_400_000;
  const fresh = tips.filter((tip) => (recent.get(tip.id)?.getTime() ?? -Infinity) < cutoff);
  if (fresh.length) return fresh[Math.min(fresh.length - 1, Math.floor(random() * fresh.length))]!;
  return [...tips].sort((a, b) => (recent.get(a.id)?.getTime() ?? 0) - (recent.get(b.id)?.getTime() ?? 0))[0]!;
}

/** The local calendar day (`YYYY-MM-DD`) and minute of the day in a time zone. */
function localDay(date: Date, timeZone: string): { day: string; minute: number } {
  const parts = new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).formatToParts(date);
  const get = (type: string) => parts.find((part) => part.type === type)?.value ?? "";
  return { day: `${get("year")}-${get("month")}-${get("day")}`, minute: Number(get("hour")) * 60 + Number(get("minute")) };
}

/** The post: a translated heading, the tip as written (guides are English), and a link to the full guide when known. */
function formatTip(tip: DailyTip, guideUrl: string | null, language: BotLanguage): string {
  const lines = [`💡 **${translate(language, "Tip of the day")}**`, tip.text];
  const title = tip.guideTitle.replace(/[[\]]/g, "");
  lines.push(guideUrl ? `-# ${translate(language, "Full guide:")} [${title}](<${guideUrl}>)` : `-# ${translate(language, "From the guide:")} ${title}`);
  return lines.join("\n").slice(0, 2000);
}

/**
 * Reads `DAILY_TIP_CHANNEL_ID`, `DAILY_TIP_TIME` (24-hour `HH:MM`, default 12:00) and `DAILY_TIP_TIME_ZONE` (default
 * UTC). Undefined when no channel is set (the post is off). Throws on a value that is set but wrong, so a typo is
 * caught at start.
 */
function loadDailyTipConfig(env: NodeJS.ProcessEnv = process.env): DailyTipConfig | undefined {
  const channelId = env.DAILY_TIP_CHANNEL_ID?.trim();
  if (!channelId) return undefined;
  if (!/^\d{17,20}$/.test(channelId)) throw new Error("DAILY_TIP_CHANNEL_ID must be a channel ID.");
  const minute = parseClock(env.DAILY_TIP_TIME?.trim() || "12:00");
  if (minute === null) throw new Error("DAILY_TIP_TIME must be a 24-hour time such as 18:00.");
  const timeZone = normalizeTimeZone(env.DAILY_TIP_TIME_ZONE?.trim() || "America/New_York");
  if (!timeZone) throw new Error("DAILY_TIP_TIME_ZONE must be a time zone name such as UTC or Europe/Berlin.");
  return Object.freeze({ channelId, minute, timeZone });
}

export { MAX_TIP_LENGTH, MIN_TIP_LENGTH, NO_REPEAT_DAYS, TIP_TOPICS, chooseTip, extractTips, formatTip, loadDailyTipConfig, localDay, plainText, type DailyTip, type DailyTipConfig };
