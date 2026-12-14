import { isPrimaryShard } from "../../shared/process/shardIdentity.js";
import { RegisterBehavior, type Command } from "@sapphire/framework";
import { ApplicationCommandType, ApplicationIntegrationType, InteractionContextType, type MessageApplicationCommandData, type UserApplicationCommandData } from "discord.js";
import { localizeCommandData } from "../i18n/commandLocalizations.js";

type ChatInputCommandDefinition = Parameters<Command.Registry["registerChatInputCommand"]>[0];

/** A right-click "Apps" command on a message, as plain Discord JSON so tests can read it. */
interface MessageContextMenuDefinition {
  name: string;
  name_localizations?: Record<string, string>;
}

interface ContextConfigurable {
  setContexts(...contexts: InteractionContextType[]): unknown;
  setIntegrationTypes(...types: ApplicationIntegrationType[]): unknown;
}

function isContextConfigurable(value: unknown): value is ContextConfigurable {
  return typeof value === "object" && value !== null &&
    typeof (value as Partial<ContextConfigurable>).setContexts === "function" &&
    typeof (value as Partial<ContextConfigurable>).setIntegrationTypes === "function";
}

/** Commands are guild-only: no DMs, group DMs or user installs, where guild roles cannot be checked. */
function restrictToGuilds(command: ChatInputCommandDefinition): ChatInputCommandDefinition {
  if (isContextConfigurable(command)) {
    command.setContexts(InteractionContextType.Guild);
    command.setIntegrationTypes(ApplicationIntegrationType.GuildInstall);
    return command;
  }
  if (typeof command === "function") {
    return (builder) => {
      const built = command(builder);
      builder.setContexts(InteractionContextType.Guild).setIntegrationTypes(ApplicationIntegrationType.GuildInstall);
      return built;
    };
  }
  return { ...command, contexts: [InteractionContextType.Guild], integration_types: [ApplicationIntegrationType.GuildInstall] };
}

interface JsonBuildable {
  toJSON(): object;
}

function isJsonBuildable(value: unknown): value is JsonBuildable {
  return typeof value === "object" && value !== null && typeof (value as Partial<JsonBuildable>).toJSON === "function";
}

/** Builders become plain JSON with German/French descriptions; callbacks are left as they are. */
function withLocalizations(command: ChatInputCommandDefinition): ChatInputCommandDefinition {
  if (typeof command === "function") return command;
  const json = isJsonBuildable(command) ? command.toJSON() : command;
  return localizeCommandData(json) as ChatInputCommandDefinition;
}

function registerApplicationCommand(registry: Command.Registry, command: ChatInputCommandDefinition): void {
  // Dev note: One shard holds the registration pen; the others avoid duplicate paperwork.
  if (!isPrimaryShard()) {
    return;
  }

  registry.registerChatInputCommand(restrictToGuilds(withLocalizations(command)), {
    behaviorWhenNotIdentical: RegisterBehavior.Overwrite,
  });
}

/**
 * Registers a message "Apps" command (right-click a message → Apps). Discord shows these by name only, with no
 * description, so unlike slash commands their names carry the translations. Guild-only, like every other command.
 */
function registerMessageContextMenuCommand(registry: Command.Registry, command: MessageContextMenuDefinition): void {
  if (!isPrimaryShard()) return;
  const data: MessageApplicationCommandData = {
    name: command.name,
    type: ApplicationCommandType.Message,
    contexts: [InteractionContextType.Guild],
    integrationTypes: [ApplicationIntegrationType.GuildInstall],
    ...(command.name_localizations ? { nameLocalizations: command.name_localizations } : {}),
  };
  registry.registerContextMenuCommand(data, { behaviorWhenNotIdentical: RegisterBehavior.Overwrite });
}

/** Registers a member "Apps" command (right-click a member → Apps). Named and translated like the message commands. */
function registerUserContextMenuCommand(registry: Command.Registry, command: MessageContextMenuDefinition): void {
  if (!isPrimaryShard()) return;
  const data: UserApplicationCommandData = {
    name: command.name,
    type: ApplicationCommandType.User,
    contexts: [InteractionContextType.Guild],
    integrationTypes: [ApplicationIntegrationType.GuildInstall],
    ...(command.name_localizations ? { nameLocalizations: command.name_localizations } : {}),
  };
  registry.registerContextMenuCommand(data, { behaviorWhenNotIdentical: RegisterBehavior.Overwrite });
}

export { registerApplicationCommand, registerMessageContextMenuCommand, registerUserContextMenuCommand, restrictToGuilds, withLocalizations, type MessageContextMenuDefinition };
