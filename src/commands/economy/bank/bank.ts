import { Command, container } from "@sapphire/framework";
import { MessageFlags, SlashCommandBuilder, type AutocompleteInteraction, type ChatInputCommandInteraction } from "discord.js";

import { scopedLogger } from "../../../client/logger.js";
import { BankRefusedError, BankUnavailableError, type BankMember, type DashboardBankClient } from "../../../infrastructure/http/dashboard/DashboardBankClient.js";
import { requestReference } from "../../../modules/system/requestReference.js";
import { PAY_NOTE_MAX, bankBalanceBody, bankHistoryBody, cachedLots, forgetLots, lotChoices, parseSolarisAmount, withdrawalKey, withdrawalResult } from "../../../modules/players/bank/bankCard.js";
import { askToConfirm, bankReply as reply, finishPayment } from "../../../modules/players/bank/bankPayments.js";
import { createActorContext } from "../../../shared/actors/createActorContext.js";
import { withDeadline } from "../../../shared/async/withDeadline.js";
import { PANEL_COLORS } from "../../../shared/discord/panelStyle.js";
import { registerApplicationCommand } from "../../../support/commands/registerApplicationCommand.js";

const DESCRIPTION = "See your player bank and its history, take Solaris or items out, or pay a member.";
/** Autocomplete must answer within Discord's three seconds. */
const SUGGESTION_DEADLINE_MS = 2_500;

export const data = new SlashCommandBuilder()
  .setName("bank")
  .setDescription(DESCRIPTION)
  .addSubcommand((sub) => sub.setName("balance").setDescription("See your stored Solaris, items and recent transfers."))
  .addSubcommand((sub) => sub
    .setName("history")
    .setDescription("See your past deposits and withdrawals.")
    .addIntegerOption((option) => option.setName("page").setDescription("Which page; 1 is the newest.").setMinValue(1).setMaxValue(20)))
  .addSubcommand((sub) => sub
    .setName("pay")
    .setDescription("Send Solaris from your bank to another linked member.")
    .addUserOption((option) => option.setName("member").setDescription("Who receives it.").setRequired(true))
    .addStringOption((option) => option.setName("amount").setDescription("How many Solaris, for example 25000.").setRequired(true).setMaxLength(24))
    .addStringOption((option) => option.setName("note").setDescription("An optional note for them.").setMaxLength(PAY_NOTE_MAX)))
  .addSubcommandGroup((group) => group
    .setName("withdraw")
    .setDescription("Move something from your bank to your character while you are logged out.")
    .addSubcommand((sub) => sub
      .setName("solaris")
      .setDescription("Move Solaris from your bank to your character while you are logged out.")
      .addStringOption((option) => option.setName("amount").setDescription("How many Solaris, for example 25000.").setRequired(true).setMaxLength(24)))
    .addSubcommand((sub) => sub
      .setName("item")
      .setDescription("Move an item from your bank to your character while you are logged out.")
      .addStringOption((option) => option.setName("item").setDescription("The stored item; start typing to pick one.").setRequired(true).setAutocomplete(true).setMaxLength(100))
      .addIntegerOption((option) => option.setName("quantity").setDescription("How many (default 1).").setMinValue(1).setMaxValue(1_000_000))));

function memberOf(interaction: ChatInputCommandInteraction | AutocompleteInteraction): BankMember | null {
  const actor = createActorContext(interaction, "bank");
  const guildId = actor.guildId ?? interaction.client.allowedGuildIds?.[0];
  return guildId ? { userId: actor.userId, guildId, username: actor.username, roleIds: actor.roleIds } : null;
}

function refusalText(error: BankRefusedError): string {
  if (error.code === "NOT_LINKED") return "Link your game character with the player link panel first, then try again.";
  return error.reason;
}

/** `/bank`: the member's own dashboard bank. Always private: balances and items are nobody else's business. */
export async function execute(interaction: ChatInputCommandInteraction): Promise<void> {
  const bank = interaction.client.dashboardBank;
  if (!bank) {
    await interaction.reply({ ...reply("The bank is not set up on this bot (it needs `DASHBOARD_URL` and `DASHBOARD_API_TOKEN`).", PANEL_COLORS.warning), flags: MessageFlags.IsComponentsV2 | MessageFlags.Ephemeral });
    return;
  }
  await interaction.deferReply({ flags: MessageFlags.Ephemeral });
  const member = memberOf(interaction);
  const group = interaction.options.getSubcommandGroup(false);
  const sub = interaction.options.getSubcommand();
  try {
    if (!member) throw new Error("No community server for the bank");
    if (sub === "pay") {
      await pay(interaction, bank, member);
      return;
    }
    if (sub === "history") {
      const { history, url } = await bank.history(member, interaction.options.getInteger("page") ?? 1);
      await interaction.editReply(reply(bankHistoryBody(history, url), PANEL_COLORS.info));
      return;
    }
    if (group !== "withdraw") {
      const { bank: view, url } = await bank.view(member);
      await interaction.editReply(reply(bankBalanceBody(view, url), view.enabled ? PANEL_COLORS.info : PANEL_COLORS.warning));
      return;
    }
    const idempotencyKey = withdrawalKey(interaction.id);
    let result;
    if (sub === "solaris") {
      const amount = parseSolarisAmount(interaction.options.getString("amount", true));
      if (!amount) {
        await interaction.editReply(reply("Type a whole number of Solaris, for example `25000`.", PANEL_COLORS.warning));
        return;
      }
      result = await bank.withdraw(member, { asset: "solaris", amount, idempotencyKey });
    } else {
      const lot = interaction.options.getString("item", true);
      const quantity = interaction.options.getInteger("quantity") ?? 1;
      result = await bank.withdraw(member, { asset: "item", lot, quantity, idempotencyKey });
    }
    forgetLots(member.userId);
    const { body, ok } = withdrawalResult(result.transfer, result.url);
    await interaction.editReply(reply(body, ok === true ? PANEL_COLORS.success : ok === false ? PANEL_COLORS.danger : PANEL_COLORS.warning));
  } catch (error: unknown) {
    if (error instanceof BankRefusedError) {
      await interaction.editReply(reply(refusalText(error), PANEL_COLORS.warning));
      return;
    }
    const older = error instanceof BankUnavailableError && error.reason === "unsupported";
    // Dev note: a withdrawal that timed out is never retried here; the dashboard parks it rather than paying twice.
    scopedLogger(container.logger, "PLAYERS").warn("Unable to reach the dashboard bank for /bank.", error);
    await interaction.editReply(reply(
      (older
        ? "The dashboard is too old for this. Ask staff to update it."
        : sub === "pay"
          ? "The bank did not answer. Check your bank on the dashboard before paying again."
          : group === "withdraw"
          ? "The bank did not answer. If you asked for a withdrawal, check your bank on the dashboard before trying again."
          : "Your bank is unavailable right now. Please try again shortly.") + requestReference(error),
      PANEL_COLORS.danger,
    ));
  }
}

async function pay(interaction: ChatInputCommandInteraction, bank: DashboardBankClient, member: BankMember): Promise<void> {
  const recipient = interaction.options.getUser("member", true);
  const amount = parseSolarisAmount(interaction.options.getString("amount", true));
  const note = interaction.options.getString("note");
  const problem = recipient.bot
    ? "Bots have no bank."
    : recipient.id === member.userId
      ? "You cannot pay yourself."
      : amount
        ? null
        : "Type a whole number of Solaris, for example `25000`.";
  if (problem || !amount) {
    await interaction.editReply(reply(problem ?? "", PANEL_COLORS.warning));
    return;
  }
  const request = { recipientId: recipient.id, amount, ...(note ? { note } : {}), idempotencyKey: withdrawalKey(interaction.id) };
  const payment = { interaction, member, recipient, request };
  const result = await bank.pay(member, { ...request, confirmed: false });
  if (result.kind === "confirm") await askToConfirm(payment, result.amount);
  else await finishPayment(payment, result);
}

/** Suggests the member's own stored items for `/bank withdraw item`. */
export async function autocomplete(interaction: AutocompleteInteraction): Promise<void> {
  const bank = interaction.client.dashboardBank;
  const member = memberOf(interaction);
  if (!bank || !member) {
    await interaction.respond([]);
    return;
  }
  const lots = await withDeadline(cachedLots(member.userId, async () => (await bank.view(member)).bank.lots), SUGGESTION_DEADLINE_MS).catch(() => []);
  await interaction.respond(lotChoices(lots, String(interaction.options.getFocused())));
}

class BankCommand extends Command {
  public constructor(context: Command.LoaderContext, options: Command.Options) {
    super(context, { ...options, name: "bank", description: DESCRIPTION, preconditions: ["InteractionRateLimit"] });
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

export { BankCommand };
