import { Command, container } from "@sapphire/framework";
import { MessageFlags, SlashCommandBuilder, type AutocompleteInteraction, type ChatInputCommandInteraction } from "discord.js";

import { scopedLogger } from "../../../client/logger.js";
import { BankRefusedError, BankUnavailableError } from "../../../infrastructure/http/dashboard/DashboardBankClient.js";
import { WATCH_COOLDOWNS, type MarketWatch, type MarketWatchMember } from "../../../infrastructure/http/dashboard/DashboardMarketWatchClient.js";
import {
  cooldownLabel,
  marketWatchRefusalText,
  parseItemOption,
  suggestionChoices,
  watchAddedBody,
  watchChoices,
  watchListBody,
  watchRemovedBody,
} from "../../../modules/market/marketWatchCard.js";
import { requestReference } from "../../../modules/system/requestReference.js";
import { createActorContext } from "../../../shared/actors/createActorContext.js";
import { createContainer } from "../../../shared/discord/componentFactory.js";
import { PANEL_COLORS } from "../../../shared/discord/panelStyle.js";
import { registerApplicationCommand } from "../../../support/commands/registerApplicationCommand.js";

const DESCRIPTION = "Get a DM when a market item's price reaches yours, using your dashboard market planner watchlist.";
const TITLE = "## Market price alerts";
/** Discord integer options hold up to 2^53; a trillion Solaris is far beyond any listing. */
const MAX_PRICE = 1_000_000_000_000;

export const data = new SlashCommandBuilder()
  .setName("market-watch")
  .setDescription(DESCRIPTION)
  .addSubcommand((sub) => sub
    .setName("add")
    .setDescription("Watch a market item and get a DM when its lowest price reaches yours.")
    .addStringOption((option) => option.setName("item").setDescription("Start typing to pick a market item.").setRequired(true).setMaxLength(100).setAutocomplete(true))
    .addIntegerOption((option) => option.setName("below").setDescription("Alert when the lowest price is at or below this many Solaris.").setMinValue(0).setMaxValue(MAX_PRICE))
    .addIntegerOption((option) => option.setName("above").setDescription("Alert when the lowest price is at or above this many Solaris.").setMinValue(0).setMaxValue(MAX_PRICE))
    .addIntegerOption((option) => option.setName("grade").setDescription("Only this grade.").setMinValue(0).setMaxValue(99))
    .addIntegerOption((option) => option
      .setName("cooldown")
      .setDescription("The shortest time between two alerts for this item (default 1 hour).")
      .addChoices(...WATCH_COOLDOWNS.map((minutes) => ({ name: cooldownLabel(minutes), value: minutes })))))
  .addSubcommand((sub) => sub.setName("list").setDescription("Show the market items you are watching."))
  .addSubcommand((sub) => sub
    .setName("remove")
    .setDescription("Stop watching a market item.")
    .addStringOption((option) => option.setName("watch").setDescription("Start typing to pick one of your watches.").setRequired(true).setMaxLength(100).setAutocomplete(true)));

function reply(body: string, color: number) {
  return { components: [createContainer({ title: TITLE, body, color })], allowedMentions: { parse: [] }, flags: MessageFlags.IsComponentsV2 as const };
}

/** The member who ran the command. In a DM the community server stands in, as for `/bank`. */
function memberOf(interaction: ChatInputCommandInteraction | AutocompleteInteraction): MarketWatchMember | null {
  const actor = createActorContext(interaction, "market-watch");
  const guildId = actor.guildId ?? interaction.client.allowedGuildIds?.[0];
  return guildId ? { userId: actor.userId, guildId, username: actor.username, roleIds: actor.roleIds } : null;
}

/**
 * Autocomplete reads the member's own watchlist on every keystroke of `remove`; a short cache keeps that to one
 * dashboard call per member while they type. Changes made here drop the member's entry, so `remove` right after
 * `add` sees the new watch. A change made on the website shows up within the cache time.
 */
const WATCH_CACHE_MS = 20_000;
const watchCache = new Map<string, { at: number; watches: MarketWatch[] }>();

function forgetWatches(userId: string): void {
  watchCache.delete(userId);
}

async function cachedWatches(member: MarketWatchMember): Promise<MarketWatch[]> {
  const now = Date.now();
  const hit = watchCache.get(member.userId);
  if (hit && now - hit.at < WATCH_CACHE_MS) return hit.watches;
  const client = container.client.dashboardMarketWatch;
  if (!client) return [];
  const { watches } = await client.list(member);
  // Bounded: old entries go before a new one is kept, so the map never grows past the members typing right now.
  for (const [userId, entry] of watchCache) if (now - entry.at >= WATCH_CACHE_MS) watchCache.delete(userId);
  watchCache.set(member.userId, { at: now, watches });
  return watches;
}

/**
 * `/market-watch` (#74): add, list and remove market price alerts on the member's dashboard Market planner
 * (`POST /api/v1/bot/market-watch`). The dashboard's alert worker checks prices about every 10 minutes and its DMs reach
 * the member through the reminders feed, so alerts set here and on the website behave the same. Always private.
 */
export async function execute(interaction: ChatInputCommandInteraction): Promise<void> {
  const client = interaction.client.dashboardMarketWatch;
  if (!client) {
    await interaction.reply({ ...reply("Market price alerts are not set up on this bot (they need `DASHBOARD_URL` and `DASHBOARD_API_TOKEN`).", PANEL_COLORS.warning), flags: MessageFlags.IsComponentsV2 | MessageFlags.Ephemeral });
    return;
  }
  await interaction.deferReply({ flags: MessageFlags.Ephemeral });
  const sub = interaction.options.getSubcommand(true);
  try {
    const member = memberOf(interaction);
    if (!member) throw new Error("No community server for /market-watch");
    if (sub === "list") {
      const list = await client.list(member);
      await interaction.editReply(reply(watchListBody(list), PANEL_COLORS.info));
      return;
    }
    if (sub === "remove") {
      const removed = await client.remove(member, interaction.options.getString("watch", true).trim());
      forgetWatches(member.userId);
      await interaction.editReply(reply(watchRemovedBody(removed), PANEL_COLORS.success));
      return;
    }
    const below = interaction.options.getInteger("below");
    const above = interaction.options.getInteger("above");
    if (below === null && above === null) {
      await interaction.editReply(reply(marketWatchRefusalText("NO_THRESHOLD", ""), PANEL_COLORS.warning));
      return;
    }
    const { item, grade } = parseItemOption(interaction.options.getString("item", true), interaction.options.getInteger("grade"));
    const added = await client.add(member, {
      item,
      grade,
      below: below === null ? null : String(below),
      above: above === null ? null : String(above),
      cooldownMinutes: interaction.options.getInteger("cooldown") ?? 60,
    });
    forgetWatches(member.userId);
    await interaction.editReply(reply(watchAddedBody(added), PANEL_COLORS.success));
  } catch (error: unknown) {
    if (error instanceof BankRefusedError) {
      await interaction.editReply(reply(marketWatchRefusalText(error.code, error.reason), PANEL_COLORS.warning));
      return;
    }
    // A watch ID that is not a UUID can only come from typing instead of picking a suggestion.
    if (error instanceof Error && error.message === "Invalid market watch ID") {
      await interaction.editReply(reply(marketWatchRefusalText("NOT_FOUND", ""), PANEL_COLORS.warning));
      return;
    }
    const older = error instanceof BankUnavailableError && error.reason === "unsupported";
    scopedLogger(container.logger, "MARKET").warn(`Unable to reach the dashboard market watchlist for /market-watch ${sub}.`, error);
    await interaction.editReply(reply(
      (older ? "The dashboard does not have market alerts from Discord yet. Ask staff to update it." : "Market alerts are unavailable right now. Please try again shortly.") + requestReference(error),
      PANEL_COLORS.danger,
    ));
  }
}

/** Item suggestions for `add` and the member's own watches for `remove`. A failure answers no suggestions. */
export async function autocomplete(interaction: AutocompleteInteraction): Promise<void> {
  const client = interaction.client.dashboardMarketWatch;
  const member = memberOf(interaction);
  if (!client || !member) {
    await interaction.respond([]);
    return;
  }
  const focused = interaction.options.getFocused(true);
  const typed = String(focused.value);
  try {
    if (focused.name === "watch") {
      await interaction.respond(watchChoices(await cachedWatches(member), typed));
      return;
    }
    // One character matches nearly everything; wait for a second before asking the exchange.
    if (typed.trim().length < 2) {
      await interaction.respond([]);
      return;
    }
    await interaction.respond(suggestionChoices(await client.search(member, typed)));
  } catch (error: unknown) {
    scopedLogger(container.logger, "MARKET").debug("Market watch autocomplete failed.", error);
    await interaction.respond([]).catch(() => undefined);
  }
}

class MarketWatchCommand extends Command {
  public constructor(context: Command.LoaderContext, options: Command.Options) {
    super(context, { ...options, name: "market-watch", description: DESCRIPTION, preconditions: ["InteractionRateLimit"] });
  }

  public override registerApplicationCommands(registry: Command.Registry): void {
    registerApplicationCommand(registry, data);
  }

  public override chatInputRun(interaction: Command.ChatInputCommandInteraction): Promise<void> {
    return execute(interaction);
  }

  public override autocompleteRun(interaction: Command.AutocompleteInteraction): Promise<void> {
    return autocomplete(interaction);
  }
}

export { MarketWatchCommand };
