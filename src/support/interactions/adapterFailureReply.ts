import { container } from "@sapphire/framework";
import { MessageFlags, type ButtonInteraction, type ModalSubmitInteraction } from "discord.js";

import { scopedLogger } from "../../client/logger.js";
import { DiscordAdapterError } from "../../infrastructure/http/discord-adapter/DiscordAdapterClient.js";
import { formatError } from "./interactionResponses.js";

const ADAPTER_UNAVAILABLE_MESSAGE = "Character linking is unavailable right now. Please let staff know, then try again later.";
const ADAPTER_BUSY_MESSAGE = "The game console is not answering right now. Please try again in a few minutes.";
const ADAPTER_FAILED_MESSAGE = "Something went wrong while talking to the game console. Please try again later.";

/**
 * Turns a Console adapter failure into a short message for the member.
 * Setup problems (wrong token, adapter off) say to tell staff; outages say to try again soon.
 * Returns null for errors that did not come from the adapter, so callers can rethrow them.
 */
function adapterFailureMessage(error: unknown): string | null {
  if (!(error instanceof DiscordAdapterError)) return null;
  const { status } = error;
  if (status === 401 || status === 403 || status === 404 || (status === 503 && isSetupCode(error.details))) return ADAPTER_UNAVAILABLE_MESSAGE;
  if (status === 0 || status === 408 || status === 429 || status >= 500) return ADAPTER_BUSY_MESSAGE;
  return ADAPTER_FAILED_MESSAGE;
}

function isSetupCode(details: unknown): boolean {
  if (typeof details !== "object" || details === null) return false;
  const code = (details as Record<string, unknown>).code;
  return code === "bot_token_not_configured" || code === "adapter_disabled";
}

/**
 * Answers a deferred linking interaction with a friendly message when the Console adapter fails.
 * Returns false (and leaves the reply alone) for any other error so the caller can rethrow it.
 */
async function replyWithAdapterFailure(interaction: ButtonInteraction | ModalSubmitInteraction, error: unknown, action: string): Promise<boolean> {
  const message = adapterFailureMessage(error);
  if (!message) return false;
  scopedLogger(container.logger, "PLAYERS").error(`${action} failed: the game console adapter refused the request. ${formatError(error)}`, {
    interactionId: interaction.id,
    userId: interaction.user.id,
    guildId: interaction.guildId,
  });
  await interaction.editReply({ content: message });
  return true;
}

/**
 * Answers a linking button or form on a bot that has no Discord Adapter set up (no DUNE_DISCORD_ADAPTER_TOKEN).
 * A link panel can outlive that setting, so members can still press its buttons. Before #62 these handlers threw,
 * which showed the generic error card and counted as a bot error on the dashboard; a missing setting is not a crash.
 * Works whether or not the interaction was already deferred.
 */
async function replyLinkingNotSetUp(interaction: ButtonInteraction | ModalSubmitInteraction): Promise<void> {
  scopedLogger(container.logger, "PLAYERS").warn(`${interaction.customId} was used, but the Discord Adapter is not configured (DUNE_DISCORD_ADAPTER_TOKEN).`, {
    interactionId: interaction.id,
    userId: interaction.user.id,
    guildId: interaction.guildId,
  });
  if (interaction.deferred || interaction.replied) await interaction.editReply({ content: ADAPTER_UNAVAILABLE_MESSAGE });
  else await interaction.reply({ content: ADAPTER_UNAVAILABLE_MESSAGE, flags: MessageFlags.Ephemeral });
}

export { ADAPTER_BUSY_MESSAGE, ADAPTER_FAILED_MESSAGE, ADAPTER_UNAVAILABLE_MESSAGE, adapterFailureMessage, replyLinkingNotSetUp, replyWithAdapterFailure };
