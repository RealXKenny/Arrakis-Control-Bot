import { Command, container } from "@sapphire/framework";
import { MessageFlags, SlashCommandBuilder, type ChatInputCommandInteraction } from "discord.js";

import { scopedLogger } from "../../../client/logger.js";
import { BankRefusedError, BankUnavailableError } from "../../../infrastructure/http/dashboard/DashboardBankClient.js";
import type { StreakCollection, StreakMember, StreakView } from "../../../infrastructure/http/dashboard/DashboardStreaksClient.js";
import { dailyBody, dailyRefusalText, shouldCollect } from "../../../modules/players/streaks/dailyCard.js";
import { requestReference } from "../../../modules/system/requestReference.js";
import { createActorContext } from "../../../shared/actors/createActorContext.js";
import { createContainer } from "../../../shared/discord/componentFactory.js";
import { PANEL_COLORS } from "../../../shared/discord/panelStyle.js";
import { registerApplicationCommand } from "../../../support/commands/registerApplicationCommand.js";

const DESCRIPTION = "See your daily login streak and collect its Solaris rewards into your bank.";
const TITLE = "## Daily streak";

export const data = new SlashCommandBuilder().setName("daily").setDescription(DESCRIPTION);

function reply(body: string, color: number) {
  return { components: [createContainer({ title: TITLE, body, color })], allowedMentions: { parse: [] }, flags: MessageFlags.IsComponentsV2 as const };
}

/** The member who ran the command. In a DM the community server stands in; the dashboard only accepts that one. */
function memberOf(interaction: ChatInputCommandInteraction): StreakMember | null {
  const actor = createActorContext(interaction, "daily");
  const guildId = actor.guildId ?? interaction.client.allowedGuildIds?.[0];
  return guildId ? { userId: actor.userId, guildId, username: actor.username, roleIds: actor.roleIds } : null;
}

/**
 * `/daily` (#72): the member's dashboard login streak, collecting every earned streak day into their player bank.
 * The streak itself is kept by the dashboard from in-game play, so Discord and the website always agree, and the
 * dashboard's claim markers allow one payout per character and streak day whichever side collects it. Always
 * private, like `/bank`.
 */
export async function execute(interaction: ChatInputCommandInteraction): Promise<void> {
  const streaks = interaction.client.dashboardStreaks;
  if (!streaks) {
    await interaction.reply({ ...reply("Daily streaks are not set up on this bot (they need `DASHBOARD_URL` and `DASHBOARD_API_TOKEN`).", PANEL_COLORS.warning), flags: MessageFlags.IsComponentsV2 | MessageFlags.Ephemeral });
    return;
  }
  await interaction.deferReply({ flags: MessageFlags.Ephemeral });
  const member = memberOf(interaction);
  let collecting = false;
  try {
    if (!member) throw new Error("No community server for daily streaks");
    let view: StreakView = await streaks.view(member);
    let collected: StreakCollection | null = null;
    if (shouldCollect(view)) {
      collecting = true;
      try {
        ({ collected, view } = await streaks.collect(member));
      } catch (error: unknown) {
        // Another /daily or the website's Collect button got there first: nothing is lost, show the fresh streak.
        if (!(error instanceof BankRefusedError && error.code === "NOTHING_TO_COLLECT")) throw error;
        collecting = false;
        view = await streaks.view(member);
      }
    }
    const color = !view.linked ? PANEL_COLORS.warning : collected && collected.days > 0 ? PANEL_COLORS.success : PANEL_COLORS.info;
    await interaction.editReply(reply(dailyBody(view, collected), color));
  } catch (error: unknown) {
    if (error instanceof BankRefusedError) {
      await interaction.editReply(reply(dailyRefusalText(error.code, error.reason), PANEL_COLORS.warning));
      return;
    }
    const older = error instanceof BankUnavailableError && error.reason === "unsupported";
    scopedLogger(container.logger, "PLAYERS").warn("Unable to reach the dashboard streaks for /daily.", error);
    await interaction.editReply(reply(
      (older
        ? "The dashboard does not have daily streaks yet. Ask staff to update it."
        : collecting
          // Collecting is safe to repeat: the dashboard pays each streak day once, so a retry never pays twice.
          ? "The bank did not answer. Run /daily again in a moment; no reward is paid twice."
          : "Daily streaks are unavailable right now. Please try again shortly.") + requestReference(error),
      PANEL_COLORS.danger,
    ));
  }
}

class DailyCommand extends Command {
  public constructor(context: Command.LoaderContext, options: Command.Options) {
    super(context, { ...options, name: "daily", description: DESCRIPTION, preconditions: ["InteractionRateLimit"] });
  }

  public override registerApplicationCommands(registry: Command.Registry): void {
    registerApplicationCommand(registry, data);
  }

  public override chatInputRun(interaction: Command.ChatInputCommandInteraction): Promise<void> {
    return execute(interaction);
  }
}

export { DailyCommand };
