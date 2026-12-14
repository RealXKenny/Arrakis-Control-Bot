import { publishPersistentPanel } from "../../panels/persistentPanel.js";
import { ContainerBuilder, MediaGalleryBuilder, MediaGalleryItemBuilder, MessageFlags, SeparatorSpacingSize, type Client, type MessageCreateOptions } from "discord.js";
import { createHash } from "node:crypto";

import { createPanelBanner } from "../../../shared/discord/imageFactory.js";
import { containsText } from "../../../shared/discord/containsText.js";
import { DISCORD_LIMITS, countComponents, countDisplayableText } from "../../../shared/discord/discordLimits.js";
import { PANEL_COLORS } from "../../../shared/discord/panelStyle.js";
import { legalLinks, legalLinksLine } from "../legal/legalLinks.js";
import { CLOSING, ENFORCEMENT_LADDER, INTRODUCTION, SECTIONS, WARNING_EXPIRY_DAYS, ZERO_TOLERANCE, type RuleSection } from "./rulesCatalog.js";

const PANEL_MARKER = "# 📜・CRIMSON SKIES RULES";
/** Headings of the single-message rules panels this one replaces; their message becomes part 1. */
const LEGACY_PANEL_MARKERS = ["## Community rules", "## Arrakis Community Rules"] as const;
const PANEL_IMAGE_NAME = "community-rules.png";
const PANEL_KEY = "rules";

/** Room left in every message for the Translate button the panel publisher adds. */
const TEXT_BUDGET = DISCORD_LIMITS.componentDisplayableText - 200;
const COMPONENT_BUDGET = DISCORD_LIMITS.componentCount - 4;

const continuationMarker = (part: number): string => `-# CRIMSON SKIES RULES PART ${part}`;
const partKey = (part: number): string => (part === 1 ? PANEL_KEY : `${PANEL_KEY}-part-${part}`);

/** A card that can carry a part marker as its first line when it opens a later message. */
type CardFactory = (marker?: string) => ContainerBuilder;

function card(marker?: string): ContainerBuilder {
  const builder = new ContainerBuilder().setAccentColor(PANEL_COLORS.accent);
  return marker ? builder.addTextDisplayComponents((text) => text.setContent(marker)) : builder;
}

const sectionCard = (section: RuleSection, index: number): CardFactory => (marker) => {
  const number = index + 1;
  const rules = section.rules.map((rule, ruleIndex) => `**${number}.${ruleIndex + 1}** ${rule}`).join("\n\n");
  const built = card(marker)
    .addTextDisplayComponents((text) => text.setContent(`### ${section.emoji} ${number} · ${section.title}`));
  if (section.summary) {
    const summary = section.summary;
    built.addTextDisplayComponents((text) => text.setContent(`-# ${summary}`));
  }
  return built.addTextDisplayComponents((text) => text.setContent(rules));
};

const enforcementCard: CardFactory = (marker) => {
  const ladder = ENFORCEMENT_LADDER.map((step, index) => `${index + 1}. **${step.label}** — ${step.detail}`).join("\n");
  const zeroTolerance = ZERO_TOLERANCE.map((item) => `• ${item}`).join("\n");
  return card(marker)
    .addTextDisplayComponents((text) => text.setContent("### ⚖️ ENFORCEMENT"))
    .addTextDisplayComponents((text) =>
      text.setContent(
        "Staff choose a response by severity, intent and history, and usually move up these steps for repeat problems:\n\n" +
          ladder +
          `\n\nA warning stops counting after **${WARNING_EXPIRY_DAYS} days** without another. Penalties apply in Discord and in game alike, and staff may remove anything gained by breaking a rule.`,
      ),
    )
    .addSeparatorComponents((separator) => separator.setSpacing(SeparatorSpacingSize.Small))
    .addTextDisplayComponents((text) => text.setContent(`**Straight to a permanent ban:**\n${zeroTolerance}`));
};

const closingCard = (legalLine: string | null): CardFactory => (marker) => {
  const built = card(marker)
    .addTextDisplayComponents((text) => text.setContent(CLOSING))
    .addSeparatorComponents((separator) => separator.setSpacing(SeparatorSpacingSize.Small));
  if (legalLine) built.addTextDisplayComponents((text) => text.setContent(legalLine));
  return built.addTextDisplayComponents((text) => text.setContent("-# Crimson Skies • Dune: Awakening Community Server"));
};

function headerCard(): ContainerBuilder {
  return new ContainerBuilder()
    .setAccentColor(PANEL_COLORS.accent)
    .addMediaGalleryComponents(new MediaGalleryBuilder().addItems(new MediaGalleryItemBuilder().setURL(`attachment://${PANEL_IMAGE_NAME}`).setDescription("Crimson Skies community rules banner")))
    .addTextDisplayComponents((text) => text.setContent(PANEL_MARKER))
    .addTextDisplayComponents((text) => text.setContent(INTRODUCTION));
}

const size = (cards: readonly ContainerBuilder[]): { text: number; components: number } => {
  const json = cards.map((card) => card.toJSON());
  return { text: countDisplayableText(json), components: countComponents(json) };
};

/**
 * Lays the rules out as messages, each under Discord's Components V2 text and component limits. The header opens the
 * first message and every later one starts with its part marker, so each can be recognized on its own.
 */
function buildRulesMessages(dashboardUrl?: string): ContainerBuilder[][] {
  const links = legalLinks(dashboardUrl);
  const factories = [...SECTIONS.map(sectionCard), enforcementCard, closingCard(links ? legalLinksLine(links) : null)];
  const messages: ContainerBuilder[][] = [[headerCard()]];
  for (const factory of factories) {
    const current = messages.at(-1)!;
    const plain = factory();
    const next = size([...current, plain]);
    if (next.text <= TEXT_BUDGET && next.components <= COMPONENT_BUDGET) {
      current.push(plain);
      continue;
    }
    // Dev note: The rules got long enough to need a sequel. Unlike the Dune films, nobody asked for part three.
    const fresh = [factory(continuationMarker(messages.length + 1))];
    const fits = size(fresh);
    if (fits.text > TEXT_BUDGET || fits.components > COMPONENT_BUDGET) throw new Error("A rules section is too long for one Discord message.");
    messages.push(fresh);
  }
  return messages;
}

async function ensureRulesPanel(client: Client, channelId?: string | null): Promise<void> {
  if (!channelId) {
    return;
  }

  if (!client.user) {
    throw new Error("Cannot create rules panel before the Discord client is ready.");
  }

  const channel = await client.channels.fetch(channelId);

  if (!channel || !channel.isSendable()) {
    throw new Error(`Rules panel channel ${channelId} is not a sendable channel.`);
  }

  const messages = buildRulesMessages(process.env.DASHBOARD_URL);
  // Messages are published in order, so the parts read top to bottom on a first post.
  for (const [index, cards] of messages.entries()) {
    const part = index + 1;
    const renderKey = `v1:${createHash("sha256").update(JSON.stringify(cards.map((card) => card.toJSON()))).digest("hex").slice(0, 32)}`;
    // A function, so the banner is only drawn when the message is actually posted or edited.
    const payload = (): MessageCreateOptions => ({
      components: cards,
      flags: MessageFlags.IsComponentsV2,
      allowedMentions: { parse: [] },
      ...(part === 1 ? { files: [createPanelBanner({ artwork: "rules", filename: PANEL_IMAGE_NAME, title: "Rules", subtitle: "Crimson Skies community rules", detail: "Respect • Play fair • Have fun" })] } : {}),
    });
    await publishPersistentPanel(client, channel, partKey(part), {
      matches: part === 1
        ? (message) => containsText(message.components, PANEL_MARKER) || LEGACY_PANEL_MARKERS.some((marker) => containsText(message.components, marker))
        : (message) => containsText(message.components, continuationMarker(part)),
      payload,
      renderKey,
    });
  }
}

export { buildRulesMessages, ensureRulesPanel };
