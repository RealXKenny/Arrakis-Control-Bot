import { ActionRowBuilder, ButtonBuilder, ButtonStyle, MessageFlags, type ButtonInteraction, type ChatInputCommandInteraction, type Client, type Interaction } from "discord.js";

import { scopedLogger } from "../../../client/logger.js";
import { BankRefusedError, BankUnavailableError, type BankMember } from "../../../infrastructure/http/dashboard/DashboardBankClient.js";
import type { Trade, TradeChange, TradeMember, TradeOffer } from "../../../infrastructure/http/dashboard/DashboardTradeClient.js";
import { requestReference } from "../../system/requestReference.js";
import { withDeadline } from "../../../shared/async/withDeadline.js";
import { createContainer } from "../../../shared/discord/componentFactory.js";
import { sendMemberDm } from "../../../shared/discord/memberDm.js";
import { PANEL_COLORS } from "../../../shared/discord/panelStyle.js";
import { forgetLots, itemLabel, parseSolarisAmount } from "../bank/bankCard.js";
import {
  answerPreviewBody,
  holdAnswer,
  offerCreatedBody,
  parseTradeAcceptId,
  parseTradeCancelId,
  parseTradeConfirmId,
  takeAnswer,
  tradeAcceptId,
  tradeBlock,
  tradeCancelId,
  tradeCodeNoticeBody,
  tradeKey,
  tradeNoticeBody,
  tradeRefusalText,
  TRADE_CONFIRM_PREFIX,
} from "./tradeCard.js";

type Logger = Parameters<typeof scopedLogger>[0];
type Reply = ReturnType<typeof card>;

const TITLE = "## Trades";
/** A DM to the other member must not hold up the reply; Discord refusing it (DMs closed) is normal. */
const DM_DEADLINE_MS = 5_000;
/** Trades with buttons in one `/trade list` answer, under the 40-component limit with room for the text blocks. */
const LIST_WITH_BUTTONS = 10;

function card(body: string, color: number, rows: ActionRowBuilder<ButtonBuilder>[] = []) {
  return {
    components: [createContainer({ title: TITLE, body, color, children: rows.length ? [(panel) => panel.addActionRowComponents(...rows)] : [] })],
    allowedMentions: { parse: [] },
    flags: MessageFlags.IsComponentsV2 as const,
  };
}

/** The name the other member sees: server nickname, then Discord display name, then username. */
function displayNameOf(interaction: Interaction): string {
  const member = interaction.member;
  if (member && "displayName" in member && typeof member.displayName === "string") return member.displayName;
  if (member && "nick" in member && typeof member.nick === "string" && member.nick) return member.nick;
  return interaction.user.displayName || interaction.user.username;
}

/**
 * The member who acted. Buttons pressed in a DM have no guild, so the community server stands in: trades belong to
 * the member, and the dashboard only accepts its own server anyway.
 */
export function tradeMemberOf(interaction: Interaction): TradeMember | null {
  if (interaction.guildId && !interaction.client.allowedGuildIds.includes(interaction.guildId)) return null;
  const guildId = interaction.guildId ?? interaction.client.allowedGuildIds?.[0];
  return guildId ? { userId: interaction.user.id, guildId, username: interaction.user.username, displayName: displayNameOf(interaction) } : null;
}

function bankMemberOf(interaction: ChatInputCommandInteraction, member: TradeMember): BankMember {
  const roleIds = interaction.inGuild() && interaction.member && "roles" in interaction.member && "cache" in interaction.member.roles
    ? [...interaction.member.roles.cache.keys()]
    : [];
  return { userId: member.userId, guildId: member.guildId, username: member.username, roleIds };
}

function actionRow(trade: Trade): ActionRowBuilder<ButtonBuilder> | null {
  const buttons: ButtonBuilder[] = [];
  if (trade.canAccept) buttons.push(new ButtonBuilder().setCustomId(tradeAcceptId(trade)).setStyle(ButtonStyle.Success).setLabel("Accept"));
  if (trade.canCancel) buttons.push(new ButtonBuilder().setCustomId(tradeCancelId(trade)).setStyle(ButtonStyle.Danger).setLabel("Cancel trade"));
  return buttons.length ? new ActionRowBuilder<ButtonBuilder>().addComponents(buttons) : null;
}

function failureCard(error: unknown, changing: boolean, logger: Logger): Reply {
  if (error instanceof BankRefusedError) return card(tradeRefusalText(error.code, error.reason), PANEL_COLORS.warning);
  const older = error instanceof BankUnavailableError && error.reason === "unsupported";
  // Dev note: a trade change that timed out is never retried here; the dashboard's compare-and-set keeps it single.
  scopedLogger(logger, "PLAYERS").warn("Unable to reach the dashboard trades for /trade.", error);
  return card(
    (older
      ? "The dashboard does not have trades yet. Ask staff to update it."
      : changing
        ? "The bank did not answer. Check your trades with `/trade list` before trying again."
        : "Trades are unavailable right now. Please try again shortly.") + requestReference(error),
    PANEL_COLORS.danger,
  );
}

/**
 * DMs a member, in their language, through the shared DM helper. Returns whether Discord took it; a closed DM or a
 * member who left is normal and only logged at debug level.
 */
async function directMessage(client: Client, userId: string, body: string, rows: ActionRowBuilder<ButtonBuilder>[], logger: Logger): Promise<boolean> {
  try {
    const user = await client.users.fetch(userId);
    if (user.bot) return false;
    await withDeadline(sendMemberDm(client, user, {
      components: [createContainer({ title: TITLE, body, color: PANEL_COLORS.info, children: rows.length ? [(panel) => panel.addActionRowComponents(...rows)] : [] })],
      allowedMentions: { parse: [] },
      flags: MessageFlags.IsComponentsV2,
    }), DM_DEADLINE_MS);
    return true;
  } catch (error: unknown) {
    scopedLogger(logger, "PLAYERS").debug("A trade DM could not be delivered.", error);
    return false;
  }
}

/** Tells the other member about a change the dashboard flagged as news for them (`notify`). */
async function tellOther(client: Client, change: TradeChange, actorName: string, logger: Logger): Promise<void> {
  if (!change.notify) return;
  const body = tradeNoticeBody(change.trade, actorName, change.url);
  if (!body) return;
  // The proposer gets Accept/Cancel for the exact revision the partner answered.
  const row = change.trade.state === "answered"
    ? new ActionRowBuilder<ButtonBuilder>().addComponents(
      new ButtonBuilder().setCustomId(tradeAcceptId(change.trade)).setStyle(ButtonStyle.Success).setLabel("Accept"),
      new ButtonBuilder().setCustomId(tradeCancelId(change.trade)).setStyle(ButtonStyle.Danger).setLabel("Cancel trade"),
    )
    : null;
  await directMessage(client, change.notify, body, row ? [row] : [], logger);
}

/** One side of an offer from the command options: Solaris and at most one item, as Discord can ask for in one go. */
function offerFrom(interaction: ChatInputCommandInteraction): TradeOffer | string {
  const typed = interaction.options.getString("solaris");
  const solaris = typed === null ? "0" : parseSolarisAmount(typed);
  if (solaris === null) return "Type a whole number of Solaris, for example `25000`.";
  const lot = interaction.options.getString("item");
  const quantity = interaction.options.getInteger("quantity") ?? 1;
  const items = lot ? [{ lot, quantity }] : [];
  if (solaris === "0" && !items.length) return "Put at least some Solaris or one item in your side of the trade.";
  return { solaris, items };
}

/** `/trade offer|answer|list`. Always private: what members hold and trade is nobody else's business. */
export async function runTradeCommand(interaction: ChatInputCommandInteraction, logger: Logger): Promise<void> {
  const trades = interaction.client.dashboardTrades;
  if (!trades) {
    await interaction.reply({ ...card("Trades are not set up on this bot (they need `DASHBOARD_URL` and `DASHBOARD_API_TOKEN`).", PANEL_COLORS.warning), flags: MessageFlags.IsComponentsV2 | MessageFlags.Ephemeral });
    return;
  }
  await interaction.deferReply({ flags: MessageFlags.Ephemeral });
  const member = tradeMemberOf(interaction);
  const sub = interaction.options.getSubcommand();
  try {
    if (!member) throw new Error("No community server for trades");
    if (sub === "list") {
      const { trades: list, url } = await trades.list(member);
      if (!list.length) {
        await interaction.editReply(card(`You have no trades yet. Start one with \`/trade offer\`.\n-# ${url}`, PANEL_COLORS.info));
        return;
      }
      const rows = list.slice(0, LIST_WITH_BUTTONS).map(actionRow).filter((row): row is ActionRowBuilder<ButtonBuilder> => row !== null);
      await interaction.editReply(card(`${list.map(tradeBlock).join("\n\n")}\n\n-# Every trade: ${url}`, PANEL_COLORS.info, rows.slice(0, 5)));
      return;
    }
    const offer = offerFrom(interaction);
    if (typeof offer === "string") {
      await interaction.editReply(card(offer, PANEL_COLORS.warning));
      return;
    }
    if (sub === "offer") {
      const change = await trades.propose(member, offer, tradeKey(interaction.id));
      forgetLots(member.userId);
      const partner = interaction.options.getUser("partner");
      let told: boolean | null = null;
      if (partner && partner.id !== member.userId && !partner.bot && change.trade.code) {
        told = await directMessage(interaction.client, partner.id, tradeCodeNoticeBody(change.trade, member.displayName, change.url), [], logger);
      }
      const row = actionRow(change.trade);
      await interaction.editReply(card(offerCreatedBody(change.trade, change.url, told), PANEL_COLORS.success, row ? [row] : []));
      return;
    }
    // answer: preview first, so the partner sees what they get before anything leaves their bank.
    const code = interaction.options.getString("code", true).trim().toUpperCase();
    if (!/^[A-Z0-9]{4,16}$/.test(code)) {
      await interaction.editReply(card("That is not a trade code. Codes are letters and numbers, like `K7M2Q9XP`.", PANEL_COLORS.warning));
      return;
    }
    const { preview } = await trades.preview(member, code);
    const names: string[] = [];
    if (offer.items.length) {
      const bank = interaction.client.dashboardBank;
      const lots = bank ? (await bank.view(bankMemberOf(interaction, member))).bank.lots : [];
      for (const line of offer.items) {
        const lot = lots.find((entry) => entry.lot === line.lot);
        if (!lot) {
          await interaction.editReply(card("That item is not in your bank. Pick one from the list while typing.", PANEL_COLORS.warning));
          return;
        }
        names.push(itemLabel(lot.item));
      }
    }
    const token = holdAnswer({ userId: member.userId, code, rev: preview.rev, offer });
    const row = new ActionRowBuilder<ButtonBuilder>().addComponents(
      new ButtonBuilder().setCustomId(`${TRADE_CONFIRM_PREFIX}${token}`).setStyle(ButtonStyle.Success).setLabel("Confirm"),
    );
    await interaction.editReply(card(answerPreviewBody(preview, offer, names), PANEL_COLORS.info, [row]));
  } catch (error: unknown) {
    await interaction.editReply(failureCard(error, sub === "offer", logger));
  }
}

/**
 * The buttons: Confirm (partner answers the previewed revision), Accept (proposer accepts the shown revision) and
 * Cancel. The message is redrawn with the dashboard's answer, never with what the bot assumed, and the other member is
 * told when the dashboard says the change is news for them.
 */
export async function pressTradeButton(interaction: ButtonInteraction, logger: Logger): Promise<void> {
  const trades = interaction.client.dashboardTrades;
  const member = tradeMemberOf(interaction);
  if (!trades || !member) {
    await interaction.reply({ content: "Trades are unavailable right now. Please try again shortly.", flags: MessageFlags.Ephemeral, allowedMentions: { parse: [] } });
    return;
  }
  const confirm = parseTradeConfirmId(interaction.customId);
  const accept = parseTradeAcceptId(interaction.customId);
  const cancel = parseTradeCancelId(interaction.customId);
  if (confirm) {
    const held = takeAnswer(confirm, member.userId);
    if (held === "other") {
      await interaction.reply({ content: "Only the player who ran `/trade answer` can confirm it.", flags: MessageFlags.Ephemeral, allowedMentions: { parse: [] } });
      return;
    }
    if (held === "expired") {
      await interaction.reply({ content: "This confirmation expired. Run `/trade answer` again.", flags: MessageFlags.Ephemeral, allowedMentions: { parse: [] } });
      return;
    }
    await interaction.deferUpdate();
    await change(interaction, member, () => trades.answer(member, held.code, held.rev, held.offer), logger);
    return;
  }
  if (!accept && !cancel) {
    await interaction.reply({ content: "That button is no longer valid. Use `/trade list`.", flags: MessageFlags.Ephemeral, allowedMentions: { parse: [] } });
    return;
  }
  await interaction.deferUpdate();
  await change(interaction, member, () => (accept ? trades.accept(member, accept.id, accept.rev) : trades.cancel(member, cancel!)), logger);
}

async function change(interaction: ButtonInteraction, member: TradeMember, run: () => Promise<TradeChange>, logger: Logger): Promise<void> {
  try {
    const result = await run();
    forgetLots(member.userId);
    const row = actionRow(result.trade);
    await interaction.editReply(card(`${tradeBlock(result.trade)}\n\n-# Every trade: ${result.url}`, PANEL_COLORS.success, row ? [row] : []));
    await tellOther(interaction.client, result, member.displayName, logger);
  } catch (error: unknown) {
    // The original message stays as it was; the reason goes to the presser only.
    const failure = failureCard(error, true, logger);
    await interaction.followUp({ ...failure, flags: MessageFlags.IsComponentsV2 | MessageFlags.Ephemeral });
  }
}
