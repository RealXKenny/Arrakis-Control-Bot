import { ButtonBuilder, ButtonStyle, ContainerBuilder, SeparatorSpacingSize } from "discord.js";

import type { RoadmapEntry } from "../../infrastructure/http/dashboard/DashboardRoadmapClient.js";
import { truncateDiscordText } from "../../shared/discord/discordLimits.js";
import { PANEL_COLORS } from "../../shared/discord/panelStyle.js";

type RoadmapStatus = RoadmapEntry["status"];
const STATUS_ORDER: readonly RoadmapStatus[] = ["in-progress", "testing", "planned", "released"];
const STATUS_LABELS: Readonly<Record<RoadmapStatus, string>> = Object.freeze({ "in-progress": "🛠️ In development", testing: "🧪 Testing", planned: "🗺️ Planned", released: "✅ Released" });
const CATEGORY_LABELS: Readonly<Record<RoadmapEntry["category"], string>> = Object.freeze({ dashboard: "Dashboard", bot: "Bot", integrations: "Integrations", infrastructure: "Infrastructure" });
const PER_STATUS = 8;
const MAX_TEXT = 3_200;

/** Inline-safe title: no markdown links or mentions can be smuggled in from an issue title. */
function plain(text: string, length: number): string {
  return truncateDiscordText(text.replace(/[\r\n]+/g, " ").replace(/[[\]()<>@*_`~|#]/g, ""), length, "…");
}

/**
 * `/roadmap`: what is being built, tested and planned, newest changes first within each status. Released entries are
 * shown only when asked for, so the default view stays about what is coming.
 */
function buildRoadmapView(input: { entries: readonly RoadmapEntry[]; status?: RoadmapStatus | null; origin: string; stale?: boolean }): ContainerBuilder {
  const statuses = input.status ? [input.status] : STATUS_ORDER.filter((status) => status !== "released");
  const blocks: string[] = [];
  let shown = 0;
  for (const status of statuses) {
    const entries = input.entries
      .filter((entry) => entry.status === status)
      .sort((a, b) => (Date.parse(b.updatedAt) || 0) - (Date.parse(a.updatedAt) || 0));
    if (!entries.length) continue;
    const lines = entries.slice(0, PER_STATUS).map((entry) => {
      const target = entry.targetVersion ? ` · v${entry.targetVersion}` : "";
      const title = entry.url ? `[${plain(entry.title, 90)}](${entry.url})` : plain(entry.title, 90);
      return `- ${title} · ${CATEGORY_LABELS[entry.category]}${target}`;
    });
    if (entries.length > PER_STATUS) lines.push(`-# …and ${entries.length - PER_STATUS} more on the dashboard.`);
    const block = `### ${STATUS_LABELS[status]} (${entries.length})\n${lines.join("\n")}`;
    if (blocks.join("\n\n").length + block.length > MAX_TEXT) break;
    blocks.push(block);
    shown += entries.length;
  }
  const body = shown ? blocks.join("\n\n") : input.status ? `Nothing is ${STATUS_LABELS[input.status].slice(3).toLowerCase()} right now.` : "Nothing is planned or in progress right now.";
  const container = new ContainerBuilder()
    .setAccentColor(PANEL_COLORS.violet)
    .addTextDisplayComponents((display) => display.setContent("## Arrakis Control Roadmap\n-# What's being built for the bot and the dashboard"))
    .addSeparatorComponents((separator) => separator.setSpacing(SeparatorSpacingSize.Small))
    .addTextDisplayComponents((display) => display.setContent(body));
  if (input.stale) container.addTextDisplayComponents((display) => display.setContent("-# The dashboard could not be reached just now, so this may be out of date."));
  return container.addActionRowComponents((row) => row.addComponents(
    new ButtonBuilder().setLabel("Open the roadmap").setEmoji("🗺️").setStyle(ButtonStyle.Link).setURL(`${input.origin}/roadmap`),
  ));
}

export { buildRoadmapView, STATUS_ORDER as ROADMAP_STATUSES };
export type { RoadmapStatus };
