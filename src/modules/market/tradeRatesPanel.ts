import { createHash } from "node:crypto";
import { ContainerBuilder, MediaGalleryBuilder, MediaGalleryItemBuilder, MessageFlags, SeparatorSpacingSize, escapeMarkdown, type Client, type Message, type MessageCreateOptions } from "discord.js";

import { createLogger } from "../../client/logger.js";
import type { TradeRatesPanelConfig } from "../../infrastructure/config/communityPanels.js";
import type { DuneApi } from "../../infrastructure/http/dune-console/DuneApi.js";
import { containsText } from "../../shared/discord/containsText.js";
import { truncateDiscordText } from "../../shared/discord/discordLimits.js";
import { createPanelBanner } from "../../shared/discord/imageFactory.js";
import { PANEL_COLORS } from "../../shared/discord/panelStyle.js";
import { isPrimaryShard } from "../../shared/process/shardIdentity.js";
import { catalogItemName } from "../players/administration/gameCatalogs.js";
import { publishPersistentPanel } from "../panels/persistentPanel.js";
import { calculateBuybackPrice, formatMarketNumber, parseBuybackPercent, parseMarketPage } from "./marketFormatter.js";

/**
 * The trade rates channel's live post (`TRADE_RATES_CHANNEL_ID`): the CHOAM Exchange right now (listings, items, the
 * Market Bot's buyback rate) and the most listed items with their lowest ask, stock and buyback price, plus how to
 * price-check anything else with `/market` and `/market-history`. Console GET reads only, the same ones `/market`
 * makes. Read every `TRADE_RATES_REFRESH_MINUTES` on shard 0 and edited only when what it shows changed; a failed
 * read keeps the last post.
 */

const PANEL_KEY = "trade-rates";
const PANEL_MARKER = "# 📊 TRADE RATES";
const LIVE_MARKER = "Live trade rates";
const PANEL_IMAGE_NAME = "trade-rates.png";
const TOP_ITEMS = 10;
const UPDATED = "{updated}";
/** Bumped when the layout changes, so the post is redrawn once even if the prices did not move. */
const LAYOUT_VERSION = 1;
const logger = createLogger("MARKET");

interface MarketCounts { listings: number | null; items: number | null; playerListings: number | null }

interface TradeRatesView {
  available: boolean;
  reason?: string;
  counts: MarketCounts | null;
  buybackPercent: number | null;
  /** One line per item, most listed first. */
  items: string[];
}

const record = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);
const count = (value: unknown): number | null => {
  const number = Number(value);
  return value !== null && value !== undefined && value !== "" && Number.isSafeInteger(number) && number >= 0 ? number : null;
};
const text = (value: unknown): string | undefined => {
  if (typeof value !== "string" && typeof value !== "number" && typeof value !== "bigint") return undefined;
  return String(value).trim() || undefined;
};

/** `/api/exchange/stats` totals; null when the exchange is off or the reading has none. */
function parseMarketCounts(value: unknown): MarketCounts | null {
  if (!record(value)) return null;
  if (record(value.capabilities) && value.capabilities.exchange === false) return null;
  const counts = { listings: count(value.totalListings), items: count(value.uniqueItems), playerListings: count(value.playerListings) };
  return counts.listings === null && counts.items === null ? null : counts;
}

/** `**Name** · Grade 3 — **1,234 Solaris** · 56 in stock · 12 listings · buyback 900`. */
function formatTradeRow(row: { display_name?: unknown; template_id?: unknown; quality_level?: unknown; lowest_price?: unknown; total_stock?: unknown; listing_count?: unknown }, buybackPercent: number | null): string {
  const name = escapeMarkdown(text(row.display_name) ?? catalogItemName(String(row.template_id)) ?? text(row.template_id) ?? "Unknown item").slice(0, 80);
  const grade = text(row.quality_level);
  const buyback = calculateBuybackPrice(row.lowest_price, buybackPercent);
  const parts = [`**${formatMarketNumber(row.lowest_price)} Solaris**`, `${formatMarketNumber(row.total_stock)} in stock`, `${formatMarketNumber(row.listing_count)} listings`];
  if (buyback !== null) parts.push(`buyback ${formatMarketNumber(buyback)}`);
  return `**${name}**${grade ? ` · Grade ${escapeMarkdown(grade)}` : ""} — ${parts.join(" · ")}`;
}

/** Reads the three Console views the post needs; the item list is required, the totals and buyback rate are optional. */
async function loadTradeRatesView(api: Pick<DuneApi, "call">): Promise<TradeRatesView> {
  const [items, stats, market] = await Promise.allSettled([
    api.call("GET", "/api/exchange/items", { query: { q: "", owner: "all", page: 0, pageSize: TOP_ITEMS, sortColumn: "listing_count", sortDirection: "desc" } }),
    api.call("GET", "/api/exchange/stats"),
    api.call("GET", "/api/exchange/market"),
  ]);
  if (items.status === "rejected") throw items.reason;
  const page = parseMarketPage(items.value);
  const buybackPercent = market.status === "fulfilled" ? parseBuybackPercent(market.value) : null;
  return {
    available: page.available,
    reason: page.reason,
    counts: stats.status === "fulfilled" ? parseMarketCounts(stats.value) : null,
    buybackPercent,
    items: page.rows.slice(0, TOP_ITEMS).map((row) => formatTradeRow(row, buybackPercent)),
  };
}

function overview(view: TradeRatesView): string {
  const lines = ["### 🏦 MARKET RIGHT NOW", ""];
  if (!view.available) {
    lines.push(`The CHOAM Exchange is unavailable on this server right now.${view.reason ? ` ${truncateDiscordText(escapeMarkdown(view.reason), 200)}` : ""}`);
    return lines.join("\n");
  }
  const { listings, items, playerListings } = view.counts ?? { listings: null, items: null, playerListings: null };
  if (listings !== null) lines.push(`📦 **${listings.toLocaleString("en-US")}** active listings${playerListings !== null ? ` (${playerListings.toLocaleString("en-US")} from players)` : ""}`);
  if (items !== null) lines.push(`🧾 **${items.toLocaleString("en-US")}** different items for sale`);
  lines.push(view.buybackPercent === null
    ? "💱 **Buyback:** not set on this server"
    : `💱 **Buyback:** ${view.buybackPercent}% of the lowest ask is the recommended listing price`);
  return lines.join("\n");
}

function itemsSection(view: TradeRatesView): string {
  const body = view.items.length ? view.items.join("\n") : "Nothing is listed on the exchange yet.";
  return `### 📈 MOST LISTED ITEMS\n-# Lowest asking price per item and grade on the CHOAM Exchange\n\n${body}`;
}

const PRICE_CHECKS = [
  "### 🔎 PRICE CHECKS",
  "",
  "🔹 `/market search:<item>` shows every grade's lowest ask, stock and buyback price.",
  "🔹 `/market-history item:<name>` shows how a price moved over the last five days.",
  "🔹 Buying or selling with another player? Post the **item, grade, amount and price** in the Spice Market channels and agree on the trade before handing anything over.",
].join("\n");

/** Stable key for what the post shows; it is only edited when this changes. */
function tradeRatesRenderKey(view: TradeRatesView, refreshMinutes: number): string {
  return createHash("sha256").update(JSON.stringify([view, refreshMinutes, LAYOUT_VERSION])).digest("base64url").slice(0, 24);
}

function buildTradeRatesPanel(view: TradeRatesView, refreshMinutes: number, updatedAt: number): MessageCreateOptions {
  const banner = createPanelBanner({ artwork: "market", filename: PANEL_IMAGE_NAME, title: "Trade Rates", subtitle: "CHOAM EXCHANGE", detail: "Live prices • Price checks" });
  const footer = `-# ${LIVE_MARKER} · Checked every ${refreshMinutes} minutes · Updated ${UPDATED}`.replace(UPDATED, `<t:${Math.floor(updatedAt / 1_000)}:R>`);
  const card = new ContainerBuilder()
    .setAccentColor(PANEL_COLORS.accent)
    .addMediaGalleryComponents(new MediaGalleryBuilder().addItems(new MediaGalleryItemBuilder().setURL(`attachment://${PANEL_IMAGE_NAME}`).setDescription("Trade rates banner")))
    .addTextDisplayComponents((display) => display.setContent(`${PANEL_MARKER}\nCurrent trade rates and price checks.`))
    .addSeparatorComponents((separator) => separator.setSpacing(SeparatorSpacingSize.Small))
    .addTextDisplayComponents((display) => display.setContent(overview(view)));
  if (view.available) {
    card.addSeparatorComponents((separator) => separator.setSpacing(SeparatorSpacingSize.Small))
      .addTextDisplayComponents((display) => display.setContent(truncateDiscordText(itemsSection(view), 2_200)));
  }
  card.addSeparatorComponents((separator) => separator.setSpacing(SeparatorSpacingSize.Small))
    .addTextDisplayComponents((display) => display.setContent(PRICE_CHECKS))
    .addTextDisplayComponents((display) => display.setContent(footer));
  return { components: [card], files: [banner], flags: MessageFlags.IsComponentsV2, allowedMentions: { parse: [] } };
}

/** This bot's trade rates post; `/market` replies (interaction responses) never count. */
function isTradeRatesPanel(message: Message): boolean {
  if (message.interactionMetadata || message.interaction) return false;
  return containsText(message.components, PANEL_MARKER);
}

function createTradeRatesPublisher(client: Client, config: TradeRatesPanelConfig, forceRefresh = false): (now?: number) => Promise<void> {
  let busy = false;
  return async (now = Date.now()): Promise<void> => {
    if (busy || !client.user || !isPrimaryShard()) return;
    busy = true;
    try {
      const channel = await client.channels.fetch(config.channelId);
      if (!channel?.isSendable()) throw new Error(`Trade rates channel ${config.channelId} is not a sendable channel.`);
      // A market that cannot be read keeps the last post rather than blanking it.
      const view = await loadTradeRatesView(client.duneApi);
      await publishPersistentPanel(client, channel, PANEL_KEY, {
        matches: isTradeRatesPanel,
        payload: () => buildTradeRatesPanel(view, config.refreshMinutes, now),
        renderKey: tradeRatesRenderKey(view, config.refreshMinutes),
        forceRefresh,
        keepOldest: true,
        removeDuplicates: true,
      });
    } finally {
      busy = false;
    }
  };
}

/** Checks the market every `TRADE_RATES_REFRESH_MINUTES` on shard 0; the startup panel pass posts it first. */
function startTradeRatesPanel(client: Client): NodeJS.Timeout | undefined {
  const config = client.tradeRatesPanel;
  if (!config || !isPrimaryShard()) return undefined;
  const publish = createTradeRatesPublisher(client, config);
  let failures = 0;
  return setInterval(() => {
    void publish()
      .then(() => { failures = 0; })
      .catch((error: unknown) => {
        failures++;
        // Dev note: Spice prices wobble; only shout about the outages that stick around.
        if (failures === 1 || failures % 12 === 0) logger.warn(`Unable to update the trade rates post; will retry. ${error instanceof Error ? error.message : String(error)}`);
      });
  }, config.refreshMinutes * 60_000);
}

/** Posts or edits the trade rates panel now (startup and the owner's panel refresh). */
async function refreshTradeRatesPanel(client: Client): Promise<void> {
  const config = client.tradeRatesPanel;
  if (!config || !isPrimaryShard()) return;
  await createTradeRatesPublisher(client, config, true)();
}

export { buildTradeRatesPanel, isTradeRatesPanel, loadTradeRatesView, parseMarketCounts, refreshTradeRatesPanel, startTradeRatesPanel, tradeRatesRenderKey };
export type { TradeRatesView };
