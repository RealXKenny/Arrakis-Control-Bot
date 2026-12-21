import { InteractionHandler, InteractionHandlerTypes } from "@sapphire/framework";
import { MessageFlags, type ButtonInteraction, type Interaction } from "discord.js";

import { scopedLogger } from "../../../client/logger.js";
import { BankRefusedError } from "../../../infrastructure/http/dashboard/DashboardBankClient.js";
import { bankReply, payConfirmed, takePending } from "../../../modules/players/bank/bankPayments.js";
import { requestReference } from "../../../modules/system/requestReference.js";
import { PANEL_COLORS } from "../../../shared/discord/panelStyle.js";
import { RateLimitedInteractionHandler } from "../../../support/interactions/RateLimitedInteractionHandler.js";

/** The Send and Cancel buttons of a large `/bank pay`. */
export class BankPayButtonHandler extends RateLimitedInteractionHandler<ButtonInteraction> {
  public constructor(context: InteractionHandler.LoaderContext, options: InteractionHandler.Options) {
    super(context, { ...options, interactionHandlerType: InteractionHandlerTypes.Button });
  }

  public override parse(interaction: Interaction) {
    return interaction.isButton() && interaction.customId.startsWith("bank-pay:") ? this.some() : this.none();
  }

  protected override async handle(interaction: ButtonInteraction): Promise<void> {
    const [, action, id] = interaction.customId.split(":");
    const payment = takePending(id ?? "", interaction.user.id);
    if (!payment) {
      await interaction.reply({ content: "This payment request expired. Nothing was sent.", flags: MessageFlags.Ephemeral });
      return;
    }
    await interaction.deferUpdate();
    const bank = interaction.client.dashboardBank;
    if (action !== "confirm" || !bank) {
      await payment.interaction.editReply(bankReply("Cancelled. Nothing was sent.", PANEL_COLORS.warning));
      return;
    }
    try {
      await payConfirmed(bank, payment);
    } catch (error: unknown) {
      if (error instanceof BankRefusedError) {
        await payment.interaction.editReply(bankReply(error.reason, PANEL_COLORS.warning));
        return;
      }
      scopedLogger(this.container.logger, "PLAYERS").warn("Unable to send a confirmed /bank pay.", error);
      await payment.interaction.editReply(bankReply(
        "The bank did not answer. Check your bank on the dashboard before paying again." + requestReference(error),
        PANEL_COLORS.danger,
      ));
    }
  }
}
