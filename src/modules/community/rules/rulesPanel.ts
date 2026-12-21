import { publishPersistentPanel } from "../../panels/persistentPanel.js";
import { ContainerBuilder, MediaGalleryBuilder, MediaGalleryItemBuilder, MessageFlags, SeparatorSpacingSize, type Client, type Message, type MessageCreateOptions, type SendableChannels } from "discord.js";
import { createHash } from "node:crypto";

import { createPanelBanner } from "../../../shared/discord/imageFactory.js";
import { containsText } from "../../../shared/discord/containsText.js";
import { DISCORD_LIMITS, countComponents, countDisplayableText } from "../../../shared/discord/discordLimits.js";
import { PANEL_COLORS } from "../../../shared/discord/panelStyle.js";
import { legalLinks, legalLinksLine } from "../legal/legalLinks.js";
import { RulesUnsupportedError, type DashboardRulesNotice } from "../../../infrastructure/http/dashboard/DashboardRulesClient.js";
import { BUILT_IN_RULE_BOOK, type RuleBookContent, type RuleSection } from "./rulesCatalog.js";
import { announceRulesChange } from "./rulesChangeNotice.js";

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
/** Parts the rules can never reach (20 sections need far fewer); bounds the cleanup of parts left over after the rules shrink. */
const MAX_PARTS = 12;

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

const enforcementCard = (enforcement: RuleBookContent["enforcement"]): CardFactory => (marker) => {
  const ladder = enforcement.steps.map((step, index) => `${index + 1}. **${step.label}** — ${step.detail}`).join("\n");
  const zeroTolerance = enforcement.zeroTolerance.map((item) => `• ${item}`).join("\n");
  const built = card(marker)
    .addTextDisplayComponents((text) => text.setContent("### ⚖️ ENFORCEMENT"))
    .addTextDisplayComponents((text) =>
      text.setContent(
        "Staff choose a response by severity, intent and history, and usually move up these steps for repeat problems:\n\n" +
          ladder +
          `\n\nA warning stops counting after **${enforcement.warningExpiryDays} days** without another. Penalties apply in Discord and in game alike, and staff may remove anything gained by breaking a rule.`,
      ),
    );
  if (!zeroTolerance) return built;
  return built
    .addSeparatorComponents((separator) => separator.setSpacing(SeparatorSpacingSize.Small))
    .addTextDisplayComponents((text) => text.setContent(`**Straight to a permanent ban:**\n${zeroTolerance}`));
};

const closingCard = (closing: string, legalLine: string | null): CardFactory => (marker) => {
  const built = card(marker)
    .addTextDisplayComponents((text) => text.setContent(closing))
    .addSeparatorComponents((separator) => separator.setSpacing(SeparatorSpacingSize.Small));
  if (legalLine) built.addTextDisplayComponents((text) => text.setContent(legalLine));
  return built.addTextDisplayComponents((text) => text.setContent("-# Crimson Skies • Dune: Awakening Community Server"));
};

function headerCard(introduction: string): ContainerBuilder {
  return new ContainerBuilder()
    .setAccentColor(PANEL_COLORS.accent)
    .addMediaGalleryComponents(new MediaGalleryBuilder().addItems(new MediaGalleryItemBuilder().setURL(`attachment://${PANEL_IMAGE_NAME}`).setDescription("Crimson Skies community rules banner")))
    .addTextDisplayComponents((text) => text.setContent(PANEL_MARKER))
    .addTextDisplayComponents((text) => text.setContent(introduction));
}

const size = (cards: readonly ContainerBuilder[]): { text: number; components: number } => {
  const json = cards.map((card) => card.toJSON());
  return { text: countDisplayableText(json), components: countComponents(json) };
};

/**
 * Lays the rules out as messages, each under Discord's Components V2 text and component limits. The header opens the
 * first message and every later one starts with its part marker, so each can be recognized on its own.
 */
function buildRulesMessages(dashboardUrl?: string, book: RuleBookContent = BUILT_IN_RULE_BOOK): ContainerBuilder[][] {
  const links = legalLinks(dashboardUrl);
  const factories = [...book.sections.map(sectionCard), enforcementCard(book.enforcement), closingCard(book.closing, links ? legalLinksLine(links) : null)];
  const messages: ContainerBuilder[][] = [[headerCard(book.introduction)]];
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
  if (messages.length > MAX_PARTS) throw new Error("The rules need more Discord messages than the rules panel keeps.");
  return messages;
}

/**
 * The rules to post: the dashboard's rule book once an administrator saved one, else the built-in rules (also when the
 * dashboard feed isn't set up or the dashboard is older than this bot). A dashboard that is set up but can't be read
 * throws, so the post is left as it is instead of flipping back to the built-in rules.
 */
interface RulesReading { book: RuleBookContent; notice: DashboardRulesNotice | null; revision: number | null }

async function readRules(client: Client): Promise<RulesReading> {
  if (!client.dashboardRules) return { book: BUILT_IN_RULE_BOOK, notice: null, revision: null };
  try {
    const { ruleBook, notice } = await client.dashboardRules.getRules();
    if (!ruleBook) return { book: BUILT_IN_RULE_BOOK, notice: null, revision: null };
    return { book: ruleBook, notice, revision: ruleBook.revision };
  } catch (error) {
    if (error instanceof RulesUnsupportedError) return { book: BUILT_IN_RULE_BOOK, notice: null, revision: null };
    throw error;
  }
}

/** Deletes this bot's parts after the last one still needed, so a shorter rule book leaves no stale part behind. */
async function removeLeftoverParts(client: Client, channel: SendableChannels, from: number): Promise<void> {
  for (let part = from; part <= MAX_PARTS; part++) {
    let stored = false;
    await client.panelStorage!.withPanel(channel.id, partKey(part), async (session) => {
      const row = await session.get();
      if (!row?.messageId) return;
      stored = true;
      const message: Message | undefined = await channel.messages.fetch({ message: row.messageId, force: true }).catch((error: unknown) => {
        if (typeof error === "object" && error !== null && "code" in error && error.code === 10008) return undefined;
        throw error;
      });
      if (message && message.author.id === client.user!.id) await message.delete();
      await session.save(null, null);
    });
    if (!stored) return;
  }
}

async function ensureRulesPanel(client: Client, channelId?: string | null, reading?: RulesReading): Promise<void> {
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

  const { book, notice } = reading ?? await readRules(client);
  const messages = buildRulesMessages(process.env.DASHBOARD_URL, book);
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
  await removeLeftoverParts(client, channel, messages.length + 1);
  // After the parts, so the notice sits under the rules it describes.
  await announceRulesChange(client, channel, notice);
}

export { MAX_PARTS, buildRulesMessages, ensureRulesPanel, readRules };
export type { RulesReading };
