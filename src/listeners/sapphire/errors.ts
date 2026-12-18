import {
  Events,
  Listener,
  container,
  type AutocompleteInteractionPayload,
  type ChatInputCommandErrorPayload,
  type ContextMenuCommandErrorPayload,
  type InteractionHandlerError as InteractionHandlerErrorPayload,
  type InteractionHandlerParseError as InteractionHandlerParseErrorPayload,
  type ListenerErrorPayload,
} from "@sapphire/framework";
import type { MessageContextMenuCommandInteraction, UserContextMenuCommandInteraction } from "discord.js";

import { describeInteraction, formatError, isUnknownInteractionError, respondWithInteractionError } from "../../support/interactions/interactionResponses.js";
import { scopedLogger } from "../../client/logger.js";
import { crashPlace } from "../../modules/system/crash-reports/crashReports.js";

async function handleInteractionError(error: unknown, interaction: ChatInputCommandErrorPayload["interaction"] | MessageContextMenuCommandInteraction | UserContextMenuCommandInteraction | AutocompleteInteractionPayload["interaction"] | InteractionHandlerErrorPayload["interaction"]): Promise<void> {
  const logger = scopedLogger(container.logger, "INTERACTIONS");
  if (isUnknownInteractionError(error)) {
    // Dev note: Once Discord closes the airlock, knocking again only makes the logs louder.
    logger.warn(`Ignored expired ${describeInteraction(interaction)} interaction token.`, {
      interactionId: interaction.id,
      userId: interaction.user?.id,
      guildId: interaction.guildId,
      channelId: interaction.channelId,
    });
    return;
  }
  // Counted for the dashboard's bot metrics (#95); expired tokens above are Discord timing, not bot errors.
  container.client.commandCounters?.recordError();
  // Staff crash report (#143): only where and what failed, never who; never throws or waits on Discord.
  container.client.crashReports?.report({ ...crashPlace(interaction), error, at: Date.now() });
  logger.error(`Unhandled ${describeInteraction(interaction)} interaction error. ${formatError(error)}`);
  logger.error("Interaction handler failed with full context.", {
    interaction: describeInteraction(interaction),
    interactionId: interaction.id,
    userId: interaction.user?.id,
    guildId: interaction.guildId,
    channelId: interaction.channelId,
    deferred: "deferred" in interaction ? interaction.deferred : undefined,
    replied: "replied" in interaction ? interaction.replied : undefined,
  });
  await respondWithInteractionError(interaction, error);
}

class ChatInputCommandError extends Listener<typeof Events.ChatInputCommandError> {
  public constructor(context: Listener.LoaderContext) {
    super(context, { event: Events.ChatInputCommandError, name: "ChatInputCommandError" });
  }
  public override async run(error: unknown, { interaction }: ChatInputCommandErrorPayload): Promise<void> {
    await handleInteractionError(error, interaction);
  }
}

class ContextMenuCommandError extends Listener<typeof Events.ContextMenuCommandError> {
  public constructor(context: Listener.LoaderContext) {
    super(context, { event: Events.ContextMenuCommandError, name: "ContextMenuCommandError" });
  }
  public override async run(error: unknown, { interaction }: ContextMenuCommandErrorPayload): Promise<void> {
    if (interaction.isMessageContextMenuCommand() || interaction.isUserContextMenuCommand()) await handleInteractionError(error, interaction);
  }
}

class AutocompleteError extends Listener<typeof Events.CommandAutocompleteInteractionError> {
  public constructor(context: Listener.LoaderContext) {
    super(context, { event: Events.CommandAutocompleteInteractionError, name: "AutocompleteError" });
  }
  public override async run(error: unknown, { interaction }: AutocompleteInteractionPayload): Promise<void> {
    await handleInteractionError(error, interaction);
  }
}

class InteractionHandlerError extends Listener<typeof Events.InteractionHandlerError> {
  public constructor(context: Listener.LoaderContext) {
    super(context, { event: Events.InteractionHandlerError, name: "InteractionHandlerError" });
  }
  public override async run(error: unknown, { interaction }: InteractionHandlerErrorPayload): Promise<void> {
    await handleInteractionError(error, interaction);
  }
}

class InteractionHandlerParseError extends Listener<typeof Events.InteractionHandlerParseError> {
  public constructor(context: Listener.LoaderContext) {
    super(context, { event: Events.InteractionHandlerParseError, name: "InteractionHandlerParseError" });
  }
  public override async run(error: unknown, { interaction }: InteractionHandlerParseErrorPayload): Promise<void> {
    await handleInteractionError(error, interaction);
  }
}

class ListenerError extends Listener<typeof Events.ListenerError> {
  public constructor(context: Listener.LoaderContext) {
    super(context, { event: Events.ListenerError, name: "ListenerError" });
  }
  public override run(error: unknown, { piece }: ListenerErrorPayload): void {
    scopedLogger(this.container.logger, "SAPPHIRE").error(`Listener ${piece.name} failed. ${formatError(error)}`);
    this.container.client.crashReports?.report({ source: "listener", place: `listener ${piece.name}`, error, at: Date.now() });
  }
}

export { AutocompleteError, ChatInputCommandError, ContextMenuCommandError, InteractionHandlerError, InteractionHandlerParseError, ListenerError, handleInteractionError };
