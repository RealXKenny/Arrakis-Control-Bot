import type { GuideTopic } from "../../../infrastructure/config/guides.js";

/**
 * Where the guide scout looks for new Dune: Awakening guides. Fixed in code on purpose: the bot only ever reads
 * these sites, never a link someone typed. Each source is a sitemap listing every guide page, so a new guide shows
 * up there as soon as it is published.
 */
interface GuideSite {
  name: string;
  sitemap: string;
  /** Guide pages are `https://<origin><prefix><one-segment-slug>`. */
  origin: string;
  prefix: string;
}

const GUIDE_SITES: readonly GuideSite[] = [
  { name: "Method", sitemap: "https://www.method.gg/sitemap.xml", origin: "https://www.method.gg", prefix: "/dune-awakening/" },
];

/**
 * Pages that are not guides (cosmetics catalogs, patch-note summaries, tech support and news) and guides to
 * events that are over (the Scourge event, CHOAM salvage rights).
 */
const NOT_A_GUIDE = /(scourge-event|choam-salvage|swatches|variants|skins|customize-your-appearance|known-issues|frame-stutter|patch-notes|patch-\d|roadmap|everything-we-know|companion|calculator|database)/;

/** Guide page URLs listed in a sitemap for this site: one path segment of at least four words, so section pages are left out. */
function guideUrls(site: GuideSite, sitemapXml: string): string[] {
  const urls = new Set<string>();
  for (const match of sitemapXml.matchAll(/<loc>\s*([^<\s]+)\s*<\/loc>/g)) {
    const url = match[1]!.replace(/&amp;/g, "&");
    if (!url.startsWith(site.origin + site.prefix)) continue;
    const slug = url.slice((site.origin + site.prefix).length).replace(/\/$/, "");
    if (!/^[a-z0-9]+(?:-[a-z0-9]+){3,}$/.test(slug) || NOT_A_GUIDE.test(slug)) continue;
    urls.add(`${site.origin}${site.prefix}${slug}`);
  }
  return [...urls];
}

/** Whether a page the scout found earlier is one it now leaves out (not a guide, or an event that is over). */
function isLeftOut(url: string): boolean {
  return NOT_A_GUIDE.test(url.replace(/\/$/, "").split("/").pop() ?? url);
}

/** A readable title from the page address, used until the page itself is read. */
function titleFromUrl(url: string): string {
  const slug = url.replace(/\/$/, "").split("/").pop() ?? url;
  const words = slug.replace(/-(in|for)-dune-awakening(-.*)?$/, "$2").replace(/^dune-awakening-/, "").split("-").filter(Boolean);
  const small = new Set(["a", "an", "and", "the", "of", "to", "in", "for", "on", "or", "at", "your", "with"]);
  return words.map((word, index) => (index && small.has(word) ? word : word.charAt(0).toUpperCase() + word.slice(1))).join(" ");
}

/**
 * Topic rules, first match wins: quests and dungeons, then resources, builds, crafting and tips; everything else is a guide.
 * Each entry matches whole words of the page address (`ore` matches `aluminum-ore`, not `explore`); a trailing `*`
 * matches any word starting with it.
 */
const TOPIC_RULES: readonly { topic: GuideTopic; words: readonly string[] }[] = [
  { topic: "guides", words: ["testing-station-guide", "shipwreck-guide", "walkthrough", "quest-guide", "trial-of-aql", "advanced-trainer"] },
  { topic: "resources", words: ["where-to-find", "where-to-farm", "farm", "farming", "how-to-get-and-use", "ore", "crystal*", "dust", "ice", "grease", "fur", "thermoweave", "thermocore*", "chromium", "slag", "fiber", "fabric", "leather", "compressor*", "piston*", "regulator*", "actuator*", "amplifier*", "pump*", "cooler*", "emf-generator*", "machinery", "mechanical-parts", "armor-plating", "gun-parts", "blade-parts", "sinkcharts", "fuel-cells", "carbide", "regis", "water", "spice"] },
  { topic: "builds", words: ["build-guide", "build", "class-guide", "best-skills", "best-first-base", "where-to-build", "building", "power-your-base", "circuits", "move-your-base", "base-location"] },
  { topic: "crafting", words: ["augment*", "armor-sets", "archetype", "weapons", "armor", "vehicle*", "buggy", "ornithopter", "bike", "treadwheel", "lasgun", "recycle", "tier-list", "schematic*", "tools"] },
  { topic: "game-tips", words: ["tips", "should-you", "can-you", "fast-travel", "taxes", "respec", "pvp", "faction*", "house-atreides", "atreides-or-harkonnen", "inventory", "third-ability", "character-creation", "world-map", "research-menu", "solo", "classes-explained", "specializations", "arrakeen-and-harko", "griffins-reach", "ship-manifests", "choam-cargo", "buried-treasure"] },
].map(({ topic, words }) => ({ topic: topic as GuideTopic, words }));

function matchesWord(slug: string, word: string): boolean {
  const prefix = word.endsWith("*");
  const text = (prefix ? word.slice(0, -1) : word).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return new RegExp(`(?:^|-)${text}${prefix ? "[a-z0-9]*" : ""}(?:-|$)`).test(slug);
}

function classifyGuide(url: string): GuideTopic {
  const slug = url.replace(/\/$/, "").split("/").pop() ?? url;
  return TOPIC_RULES.find((rule) => rule.words.some((word) => matchesWord(slug, word)))?.topic ?? "guides";
}

export { GUIDE_SITES, classifyGuide, guideUrls, isLeftOut, titleFromUrl };
export type { GuideSite };
