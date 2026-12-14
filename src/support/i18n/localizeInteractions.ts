import { AutocompleteInteraction, CommandInteraction, MessageComponentInteraction, ModalSubmitInteraction } from "discord.js";
import { resolveLanguage, type BotLanguage } from "../../shared/i18n/languages.js";
import { localizeChoices, localizeMessagePayload, localizeModal } from "./localizePayload.js";

const INSTALLED = Symbol.for("arrakis.i18n.interactions");

interface LocalizedInteraction {
  readonly locale?: string | null;
  readonly guildLocale?: string | null;
}

type Method = (this: LocalizedInteraction, ...args: unknown[]) => unknown;

/** The language of one interaction: the member's Discord language, then the server's, then English. */
function interactionLanguage(interaction: LocalizedInteraction): BotLanguage {
  return resolveLanguage(interaction.locale, interaction.guildLocale);
}

function wrap(prototype: object, name: string, localize: (language: BotLanguage, args: unknown[]) => unknown[]): void {
  if (!Object.prototype.hasOwnProperty.call(prototype, name)) return;
  const original = (prototype as Record<string, unknown>)[name];
  if (typeof original !== "function") return;
  const method = original as Method;
  Object.defineProperty(prototype, name, {
    configurable: true,
    writable: true,
    value: function localized(this: LocalizedInteraction, ...args: unknown[]): unknown {
      const language = interactionLanguage(this);
      return method.apply(this, language === "en" ? args : localize(language, args));
    },
  });
}

const firstPayload = (language: BotLanguage, args: unknown[]): unknown[] => [localizeMessagePayload(language, args[0]), ...args.slice(1)];
const modalPayload = (language: BotLanguage, args: unknown[]): unknown[] => [localizeModal(language, args[0]), ...args.slice(1)];
const choicePayload = (language: BotLanguage, args: unknown[]): unknown[] =>
  Array.isArray(args[0]) ? [localizeChoices(language, args[0] as Array<{ name: string }>), ...args.slice(1)] : args;

/**
 * Makes every interaction answer in the member's Discord language (any language Discord offers). Replies, edits,
 * follow-ups, component updates, modals and autocomplete choices are translated from the English text through the
 * phrase catalog, so features keep writing English and need no changes of their own. Installed once per process.
 * `BOT_TRANSLATIONS=false` keeps every reply in English.
 */
function installInteractionLocalization(env: NodeJS.ProcessEnv = process.env): boolean {
  if (/^(0|false|off|no)$/i.test(env.BOT_TRANSLATIONS?.trim() ?? "")) return false;
  const registry = globalThis as Record<symbol, unknown>;
  if (registry[INSTALLED]) return true;
  registry[INSTALLED] = true;
  for (const prototype of [CommandInteraction.prototype, MessageComponentInteraction.prototype, ModalSubmitInteraction.prototype]) {
    for (const name of ["reply", "editReply", "followUp", "update"]) wrap(prototype, name, firstPayload);
    wrap(prototype, "showModal", modalPayload);
  }
  wrap(AutocompleteInteraction.prototype, "respond", choicePayload);
  return true;
}

export { installInteractionLocalization, interactionLanguage };
