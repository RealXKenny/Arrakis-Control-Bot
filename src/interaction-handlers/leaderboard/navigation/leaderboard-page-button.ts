import { InteractionHandler, InteractionHandlerTypes } from "@sapphire/framework";
import { MessageFlags, type ButtonInteraction } from "discord.js";

import { renderSolariLeaderboard } from "../../../modules/players/leaderboard/solariLeaderboardBrowser.js";
import { createLeaderboardSession, getLeaderboardSession, isLeaderboardKind, type LeaderboardSession } from "../../../modules/players/leaderboard/solariLeaderboardSessions.js";
import { RateLimitedInteractionHandler } from "../../../support/interactions/RateLimitedInteractionHandler.js";

/**
 * `leaderboard-page:<session>:<action>[:<board>:<page>]`. The board and page let anyone page through any leaderboard:
 * the member who opened a `/leaderboard` reply pages it in place, and everyone else (or anyone after the controls
 * expired, or on a live leaderboard post, whose session is `live`) gets their own private copy at the page they asked
 * for. Buttons from before 2.0.20 carry no board and keep the old expiry message.
 */
const CUSTOM_ID = /^leaderboard-page:([A-Za-z0-9_-]+):(first|previous|next|last)(?::([a-z]+):(\d{1,5}))?$/;
/** Past the last page; the browser clamps it to the real last page. */
const LAST_PAGE = 99_999;

function targetPage(action: string | undefined, page: number, totalPages = LAST_PAGE): number {
  switch (action) {
    case "first":
      return 1;
    case "previous":
      return Math.max(1, page - 1);
    case "next":
      return Math.min(totalPages, page + 1);
    default:
      return totalPages;
  }
}

async function openPrivateCopy(interaction: ButtonInteraction, kind: LeaderboardSession["kind"], page: number): Promise<void> {
  await interaction.deferReply({ flags: MessageFlags.Ephemeral });
  const session = createLeaderboardSession({ ownerId: interaction.user.id, requestedBy: interaction.user.tag, kind, page });
  await renderSolariLeaderboard(interaction, session, true);
}

async function execute(interaction: ButtonInteraction): Promise<void> {
  const match = interaction.customId.match(CUSTOM_ID);
  const session = match ? getLeaderboardSession(match[1]!) : null;
  const action = match?.[2];

  if (!session || session.ownerId !== interaction.user.id) {
    const kind = match?.[3];
    if (isLeaderboardKind(kind)) {
      await openPrivateCopy(interaction, kind, targetPage(action, Number(match?.[4] ?? 1)));
      return;
    }
    await interaction.reply({
      content: session ? "Only the member who opened this leaderboard can use its controls." : "This leaderboard has expired. Run `/leaderboard` to open a new one.",
      flags: MessageFlags.Ephemeral,
    });
    return;
  }

  await interaction.deferUpdate();
  session.page = targetPage(action, session.page, session.totalPages);
  await renderSolariLeaderboard(interaction, session);
}

class LeaderboardPageButton extends RateLimitedInteractionHandler<ButtonInteraction> {
  public constructor(context: InteractionHandler.LoaderContext, options: InteractionHandler.Options) {
    super(context, { ...options, interactionHandlerType: InteractionHandlerTypes.Button });
  }

  public override parse(interaction: ButtonInteraction) {
    return CUSTOM_ID.test(interaction.customId) ? this.some() : this.none();
  }

  protected override handle(interaction: ButtonInteraction): Promise<void> {
    return execute(interaction);
  }
}

export { LeaderboardPageButton, execute, targetPage };
