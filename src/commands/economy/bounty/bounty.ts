import { Command, container } from "@sapphire/framework";
import { MessageFlags, SlashCommandBuilder, type AutocompleteInteraction, type ChatInputCommandInteraction } from "discord.js";

import { scopedLogger } from "../../../client/logger.js";
import type { BankMember } from "../../../infrastructure/http/dashboard/DashboardBankClient.js";
import { BountyRefusedError, BountyUnavailableError } from "../../../infrastructure/http/dashboard/DashboardBountyClient.js";
import { parseSolarisAmount } from "../../../modules/players/bank/bankCard.js";
import { bountyBoardBody, bountyKey, cancelledBody, collectBody, ownBountiesBody, ownBountyChoices, postedBody } from "../../../modules/players/bounty/bountyCard.js";
import { requestReference } from "../../../modules/system/requestReference.js";
import { createActorContext } from "../../../shared/actors/createActorContext.js";
import { withDeadline } from "../../../shared/async/withDeadline.js";
import { createContainer } from "../../../shared/discord/componentFactory.js";
import { PANEL_COLORS } from "../../../shared/discord/panelStyle.js";
import { registerApplicationCommand } from "../../../support/commands/registerApplicationCommand.js";

const DESCRIPTION = "Put Solaris on another player's head, or collect a bounty you earned in PvP.";
const TITLE = "## Bounty board";
/** Autocomplete must answer within Discord's three seconds. */
const SUGGESTION_DEADLINE_MS = 2_500;

export const data = new SlashCommandBuilder()
  .setName("bounty")
  .setDescription(DESCRIPTION)
  .addSubcommand((sub) => sub.setName("board").setDescription("See the open bounties and your own."))
  .addSubcommand((sub) => sub.setName("mine").setDescription("See the bounties you posted and how they ended."))
  .addSubcommand((sub) => sub
    .setName("post")
    .setDescription("Put Solaris from your bank on a player; whoever kills them in PvP collects it.")
    .addStringOption((option) => option.setName("target").setDescription("The player's character; start typing to pick one.").setRequired(true).setAutocomplete(true).setMaxLength(64))
    .addStringOption((option) => option.setName("amount").setDescription("How many Solaris, at least 1000.").setRequired(true).setMaxLength(24)))
  .addSubcommand((sub) => sub
    .setName("cancel")
    .setDescription("Take down one of your open bounties and get the Solaris back.")
    .addStringOption((option) => option.setName("bounty").setDescription("Your open bounty; start typing to pick one.").setRequired(true).setAutocomplete(true).setMaxLength(40)))
  .addSubcommand((sub) => sub.setName("collect").setDescription("Collect every bounty you earned with a PvP kill into your bank."));

function reply(body: string, color: number) {
  return { components: [createContainer({ title: TITLE, body, color })], allowedMentions: { parse: [] }, flags: MessageFlags.IsComponentsV2 as const };
}

function memberOf(interaction: ChatInputCommandInteraction | AutocompleteInteraction): BankMember | null {
  const actor = createActorContext(interaction, "bounty");
  const guildId = actor.guildId ?? interaction.client.allowedGuildIds?.[0];
  return guildId ? { userId: actor.userId, guildId, username: actor.username, roleIds: actor.roleIds } : null;
}

function refusalText(error: BountyRefusedError): string {
  if (error.code === "NOT_LINKED") return "Link your game character with the player link panel first, then try again.";
  return error.reason;
}

/** `/bounty`: the dashboard's bounty board. Always private; the dashboard keeps every rule and the money. */
export async function execute(interaction: ChatInputCommandInteraction): Promise<void> {
  const bounties = interaction.client.dashboardBounties;
  if (!bounties) {
    await interaction.reply({ ...reply("The bounty board is not set up on this bot (it needs `DASHBOARD_URL` and `DASHBOARD_API_TOKEN`).", PANEL_COLORS.warning), flags: MessageFlags.IsComponentsV2 | MessageFlags.Ephemeral });
    return;
  }
  await interaction.deferReply({ flags: MessageFlags.Ephemeral });
  const member = memberOf(interaction);
  const sub = interaction.options.getSubcommand();
  try {
    if (!member) throw new Error("No community server for the bounty board");
    if (sub === "post") {
      const amount = parseSolarisAmount(interaction.options.getString("amount", true));
      if (!amount) {
        await interaction.editReply(reply("Type a whole number of Solaris, for example `25000`.", PANEL_COLORS.warning));
        return;
      }
      const { bounty, url } = await bounties.post(member, { targetName: interaction.options.getString("target", true), amount, idempotencyKey: bountyKey(interaction.id) });
      await interaction.editReply(reply(postedBody(bounty, url), PANEL_COLORS.success));
      return;
    }
    if (sub === "mine") {
      const { bounties: own, total, url } = await bounties.mine(member);
      await interaction.editReply(reply(ownBountiesBody(own, total, url), PANEL_COLORS.info));
      return;
    }
    if (sub === "cancel") {
      const { bounty } = await bounties.cancel(member, interaction.options.getString("bounty", true));
      await interaction.editReply(reply(cancelledBody(bounty), PANEL_COLORS.success));
      return;
    }
    if (sub === "collect") {
      const { claimed, refused, url } = await bounties.collect(member);
      const { body, ok } = collectBody(claimed, refused, url);
      await interaction.editReply(reply(body, ok === true ? PANEL_COLORS.success : ok === false ? PANEL_COLORS.warning : PANEL_COLORS.info));
      return;
    }
    const { board, url } = await bounties.view(member);
    await interaction.editReply(reply(bountyBoardBody(board, url), board.bankOpen ? PANEL_COLORS.info : PANEL_COLORS.warning));
  } catch (error: unknown) {
    if (error instanceof BountyRefusedError) {
      await interaction.editReply(reply(refusalText(error), PANEL_COLORS.warning));
      return;
    }
    const older = error instanceof BountyUnavailableError && error.reason === "unsupported";
    // Dev note: a post that timed out is never retried here; the same interaction key would only find the same bounty.
    scopedLogger(container.logger, "PLAYERS").warn("Unable to reach the dashboard bounty board for /bounty.", error);
    await interaction.editReply(reply(
      (older
        ? "The dashboard is too old for this. Ask staff to update it."
        : sub === "post" || sub === "collect"
          ? "The bounty board did not answer. Check it on the dashboard before trying again."
          : "The bounty board is unavailable right now. Please try again shortly.") + requestReference(error),
      PANEL_COLORS.danger,
    ));
  }
}

/** Suggests target names (`/bounty post`) or the member's own open bounties (`/bounty cancel`). */
export async function autocomplete(interaction: AutocompleteInteraction): Promise<void> {
  const bounties = interaction.client.dashboardBounties;
  const member = memberOf(interaction);
  if (!bounties || !member) {
    await interaction.respond([]);
    return;
  }
  const focused = interaction.options.getFocused(true);
  const query = String(focused.value);
  if (focused.name === "target") {
    if (query.trim().length < 2) {
      await interaction.respond([]);
      return;
    }
    const names = await withDeadline(bounties.targets(member, query), SUGGESTION_DEADLINE_MS).catch(() => []);
    await interaction.respond(names.slice(0, 25).map((name) => ({ name, value: name })));
    return;
  }
  const mine = await withDeadline(bounties.view(member), SUGGESTION_DEADLINE_MS).then(({ board }) => board.mine).catch(() => []);
  await interaction.respond(ownBountyChoices(mine, query));
}

class BountyCommand extends Command {
  public constructor(context: Command.LoaderContext, options: Command.Options) {
    super(context, { ...options, name: "bounty", description: DESCRIPTION, preconditions: ["InteractionRateLimit"] });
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

export { BountyCommand };
