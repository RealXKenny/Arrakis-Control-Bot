/**
 * Game guide forums. Each forum channel set here gets the bot's written guides for its topic from
 * `data/forum-guides/<topic>/`, one forum post per guide, kept up to date when the files change. With
 * the guide scout on, the bot also looks for new Dune: Awakening guides on the web and posts a write-up
 * of each one in the forum that fits its topic.
 */
type GuideTopic = "guides" | "game-tips" | "builds" | "crafting" | "resources" | "how-to";

interface GuideForum {
  topic: GuideTopic;
  channelId: string;
}

interface GuideScoutConfig {
  /** Hours between two checks for new guides on the web. */
  intervalHours: number;
  /** Most new posts per check, so a backlog arrives a few at a time instead of flooding the forums. */
  postsPerRun: number;
  /** Whether the chatbot's AI model (CHATBOT_AI) writes each new guide in full; off posts a summary with a link. */
  ai: boolean;
}

/** What `{dashboard}` and `{#SETTING|text}` in a guide turn into (see `fillGuideLinks`). */
interface GuideLinks {
  /** The dashboard's HTTPS origin (`DASHBOARD_URL`), without a trailing slash. */
  dashboardUrl?: string;
  /** Every `*_CHANNEL_ID` setting that holds a channel ID, by setting name. */
  channels: Readonly<Record<string, string>>;
}

interface GuidesConfig {
  forums: readonly GuideForum[];
  links: GuideLinks;
  /** Whether posts end with a line crediting the sites the guide is based on. */
  showSources: boolean;
  scout?: GuideScoutConfig;
}

const GUIDE_TOPICS: readonly { topic: GuideTopic; setting: string }[] = [
  { topic: "guides", setting: "GUIDES_CHANNEL_ID" },
  { topic: "game-tips", setting: "GAME_TIPS_CHANNEL_ID" },
  { topic: "builds", setting: "BUILDS_CHANNEL_ID" },
  { topic: "crafting", setting: "CRAFTING_CHANNEL_ID" },
  { topic: "resources", setting: "RESOURCES_CHANNEL_ID" },
  // How to use the bot and the dashboard, written for members. Only the written guides go here, never the scout's.
  { topic: "how-to", setting: "HOW_TO_CHANNEL_ID" },
];

function loadGuidesConfig(env: NodeJS.ProcessEnv): GuidesConfig | undefined {
  const forums: GuideForum[] = [];
  for (const { topic, setting } of GUIDE_TOPICS) {
    const channelId = clean(env[setting]);
    if (!channelId) continue;
    if (!/^\d{17,20}$/.test(channelId)) throw new Error(`${setting} must be a valid Discord channel ID.`);
    forums.push({ topic, channelId });
  }
  if (!forums.length) return undefined;

  const scoutOn = toggle("GUIDE_SCOUT", env.GUIDE_SCOUT);
  return Object.freeze({
    forums: Object.freeze(forums),
    links: Object.freeze(guideLinks(env)),
    showSources: toggle("GUIDE_SOURCES", env.GUIDE_SOURCES),
    ...(scoutOn
      ? {
        scout: Object.freeze({
          intervalHours: whole("GUIDE_SCOUT_HOURS", env.GUIDE_SCOUT_HOURS, 6, 1, 168),
          postsPerRun: whole("GUIDE_SCOUT_POSTS_PER_RUN", env.GUIDE_SCOUT_POSTS_PER_RUN, 3, 1, 20),
          ai: toggle("GUIDE_SCOUT_AI", env.GUIDE_SCOUT_AI),
        }),
      }
      : {}),
  });
}

function guideLinks(env: NodeJS.ProcessEnv): GuideLinks {
  const channels: Record<string, string> = {};
  for (const [name, value] of Object.entries(env)) {
    if (!/^[A-Z0-9_]+_CHANNEL_ID$/.test(name)) continue;
    const id = clean(value);
    if (/^\d{17,20}$/.test(id)) channels[name] = id;
  }
  const dashboard = clean(env.DASHBOARD_URL).replace(/\/+$/, "");
  return { ...(/^https:\/\/[^\s<>()]+$/.test(dashboard) ? { dashboardUrl: dashboard } : {}), channels: Object.freeze(channels) };
}

/** An on/off setting that is on unless turned off. */
function toggle(name: string, value: string | undefined): boolean {
  const flag = clean(value).toLowerCase();
  if (flag && !["true", "1", "yes", "on", "false", "0", "no", "off"].includes(flag)) throw new Error(`${name} must be on or off.`);
  return !["false", "0", "no", "off"].includes(flag);
}

function whole(name: string, value: string | undefined, fallback: number, min: number, max: number): number {
  const text = clean(value);
  if (!text) return fallback;
  const number = Number(text);
  if (!Number.isInteger(number) || number < min || number > max) throw new Error(`${name} must be a whole number from ${min} to ${max}.`);
  return number;
}

function clean(value: string | undefined): string {
  return (value ?? "").replace(/\s+#.*$/, "").trim().replace(/^(["'])(.*)\1$/, "$2").trim();
}

export { GUIDE_TOPICS, loadGuidesConfig };
export type { GuideForum, GuideLinks, GuideScoutConfig, GuidesConfig, GuideTopic };
