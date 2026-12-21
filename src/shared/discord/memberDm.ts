import type { Client, MessageCreateOptions } from "discord.js";

/** A user or guild member: both DM the same person, and a member's id is their user id. */
interface DmTarget {
  readonly id: string;
  send(payload: MessageCreateOptions): Promise<unknown>;
}
import { resolveLanguage, type BotLanguage } from "../i18n/languages.js";
import { localizeMessagePayload } from "../../support/i18n/localizePayload.js";

/** `BOT_TRANSLATIONS=false` keeps everything the bot writes in English, DMs included. */
function translationsEnabled(env: NodeJS.ProcessEnv = process.env): boolean {
  return !/^(0|false|off|no)$/i.test(env.BOT_TRANSLATIONS?.trim() ?? "");
}

/** The community server's Discord language (its "preferred locale"), or null. */
function serverLocale(client: Client): string | null {
  const guildId = client.allowedGuildIds?.[0];
  const cache = client.guilds?.cache;
  const guild = guildId ? cache?.get(guildId) : cache?.values().next().value;
  return guild?.preferredLocale ?? null;
}

/**
 * The language to write a DM in: the language the member picked on the dashboard (when the dashboard sent it), then
 * the language their Discord was in the last time they used the bot, then the server's language, then English.
 */
async function memberLanguage(client: Client, userId: string, dashboardLocale?: string | null): Promise<BotLanguage> {
  if (!translationsEnabled()) return "en";
  const server = serverLocale(client);
  if (!client.memberLanguages) return resolveLanguage(dashboardLocale, server);
  return client.memberLanguages.languageFor(userId, { serverLocale: server, dashboardLocale });
}

/** Sends a DM in the member's language. Text without a catalog entry (player names, notes) stays as written. */
async function sendMemberDm(client: Client, user: DmTarget, payload: MessageCreateOptions, dashboardLocale?: string | null): Promise<void> {
  const language = await memberLanguage(client, user.id, dashboardLocale);
  await user.send(localizeMessagePayload(language, payload));
}

export { memberLanguage, sendMemberDm, serverLocale, translationsEnabled };
