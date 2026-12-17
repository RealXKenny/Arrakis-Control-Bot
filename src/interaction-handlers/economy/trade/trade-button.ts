import { InteractionHandler, InteractionHandlerTypes } from "@sapphire/framework";
import type { ButtonInteraction } from "discord.js";

import { pressTradeButton } from "../../../modules/players/trade/tradeActions.js";
import { TRADE_ACCEPT_PREFIX, TRADE_CANCEL_PREFIX, TRADE_CONFIRM_PREFIX } from "../../../modules/players/trade/tradeCard.js";
import { RateLimitedInteractionHandler } from "../../../support/interactions/RateLimitedInteractionHandler.js";

/**
 * The `/trade` buttons (`trade-confirm:`, `trade-accept:`, `trade-cancel:`), on private replies and in trade DMs. The
 * dashboard checks that the presser is the right member of that trade, so a forwarded button cannot act for anyone else.
 */
export class TradeButton extends RateLimitedInteractionHandler<ButtonInteraction> {
  public constructor(context: InteractionHandler.LoaderContext, options: InteractionHandler.Options) {
    super(context, { ...options, interactionHandlerType: InteractionHandlerTypes.Button });
  }

  public override parse(interaction: ButtonInteraction) {
    const id = interaction.customId;
    return id.startsWith(TRADE_CONFIRM_PREFIX) || id.startsWith(TRADE_ACCEPT_PREFIX) || id.startsWith(TRADE_CANCEL_PREFIX) ? this.some() : this.none();
  }

  protected override handle(interaction: ButtonInteraction): Promise<void> {
    return pressTradeButton(interaction, this.container.logger);
  }
}
