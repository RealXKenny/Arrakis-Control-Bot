import { container } from "@sapphire/framework";
import { ActionRowBuilder, ButtonBuilder, ModalBuilder, TextInputBuilder, TextInputStyle, ButtonStyle, ContainerBuilder, SeparatorSpacingSize, StringSelectMenuBuilder, StringSelectMenuOptionBuilder, type ButtonInteraction, type ChatInputCommandInteraction, type ModalSubmitInteraction, type StringSelectMenuInteraction } from "discord.js";

import { truncateDiscordText } from "../../shared/discord/discordLimits.js";
import { createV2Response, type ResponseBanner } from "../../shared/discord/componentFactory.js";
import { HELP_CATEGORIES, SEARCH_MAX, getHelpCategory, searchHelp, type HelpAccess, type HelpCategory, type HelpCommandEntry, type HelpSearchHit } from "./helpCatalog.js";
import type { HelpSession } from "./helpSessions.js";
import { PANEL_COLORS } from "../../shared/discord/panelStyle.js";

const RESPONSE_BANNER: ResponseBanner = { artwork: "help", title: "Command help", subtitle: "Every command in one place", detail: "Browse by category" };

const PAGE_SIZE = 6;
const ACCESS_ICONS: Record<HelpAccess, string> = { Everyone: "🌐", Staff: "🛡️", Owner: "🔒" };
type HelpInteraction = ChatInputCommandInteraction | ButtonInteraction | StringSelectMenuInteraction | ModalSubmitInteraction;

/** One command: its name and access, its description, then a short example (#147). */
function entryText(entry: HelpCommandEntry, category: HelpCategory, showCategory: boolean): string {
  const access = entry.access ?? category.access;
  const title = entry.app ? `**Apps › ${entry.name}**` : `**/${entry.name}**`;
  const where = showCategory ? ` · ${category.label}` : "";
  const lines = [`${title} ${ACCESS_ICONS[access]} \`${access}\`${where}`, truncateDiscordText(entry.description ?? getCommandDescription(entry.name), 160)];
  // Backticks inside an example would end the code span early.
  if (entry.example) lines.push(`-# Example: \`${truncateDiscordText(entry.example, 120).replaceAll("`", "'")}\``);
  return lines.join("\n");
}

function createHelpCard(session: HelpSession): ContainerBuilder {
  const category = getHelpCategory(session.categoryId) ?? HELP_CATEGORIES[0]!;
  const hits: HelpSearchHit[] = session.query ? searchHelp(session.query) : category.commands.map((entry) => ({ entry, category }));
  const totalPages = Math.max(1, Math.ceil(hits.length / PAGE_SIZE));
  session.totalPages = totalPages;
  session.page = Math.min(Math.max(1, session.page), totalPages);
  const start = (session.page - 1) * PAGE_SIZE;
  const commandText = hits.slice(start, start + PAGE_SIZE).map((hit) => entryText(hit.entry, hit.category, Boolean(session.query))).join("\n\n");
  // The search text is the member's own words: shown in a code span with backticks swapped out, never as markdown.
  const shownQuery = session.query ? truncateDiscordText(session.query, 60).replaceAll("`", "'") : "";
  const heading = session.query
    ? `### 🔎 Search: \`${shownQuery}\`\n-# ${hits.length === 1 ? "1 command" : `${hits.length} commands`} found · Page ${session.page} of ${totalPages}`
    : `### ${category.emoji} ${category.label}\n-# ${category.description} · Page ${session.page} of ${totalPages}`;
  const empty = session.query ? "No command matches that search. Try one word, such as `bank`, `music` or `storm`, or pick a category." : "No commands are registered in this category.";

  const menu = new StringSelectMenuBuilder().setCustomId(`help-category:${session.id}`).setPlaceholder(session.query ? "Pick a category" : category.label).setMinValues(1).setMaxValues(1)
    .addOptions(HELP_CATEGORIES.map((item) => new StringSelectMenuOptionBuilder().setLabel(item.label).setDescription(item.description.slice(0, 100)).setEmoji(item.emoji).setValue(item.id).setDefault(!session.query && item.id === category.id)));
  const previous = new ButtonBuilder().setCustomId(`help-page:${session.id}:previous`).setLabel("Previous").setStyle(ButtonStyle.Secondary).setDisabled(session.page <= 1);
  const next = new ButtonBuilder().setCustomId(`help-page:${session.id}:next`).setLabel("Next").setStyle(ButtonStyle.Primary).setDisabled(session.page >= totalPages);
  const search = new ButtonBuilder().setCustomId(`help-search:${session.id}`).setLabel("Search").setStyle(ButtonStyle.Secondary);
  const buttons = session.query
    ? [previous, next, search, new ButtonBuilder().setCustomId(`help-page:${session.id}:clear`).setLabel("Clear search").setStyle(ButtonStyle.Secondary)]
    : [previous, next, search];

  return new ContainerBuilder().setAccentColor(PANEL_COLORS.accent)
    .addTextDisplayComponents((text) => text.setContent("## Command Center"))
    .addTextDisplayComponents((text) => text.setContent("Pick a category or search by name or description. Each command shows who can run it and an example."))
    .addSeparatorComponents((separator) => separator.setSpacing(SeparatorSpacingSize.Small))
    .addTextDisplayComponents((text) => text.setContent(heading))
    .addTextDisplayComponents((text) => text.setContent(commandText || empty))
    .addSeparatorComponents((separator) => separator.setSpacing(SeparatorSpacingSize.Small))
    .addActionRowComponents((row) => row.setComponents(menu))
    .addActionRowComponents((row) => row.setComponents(...buttons))
    .addTextDisplayComponents((text) => text.setContent(`-# 🌐 Everyone · 🛡️ Staff · 🔒 Owner · Requested by ${session.requestedBy} · Expires after 15 minutes`));
}

/** The search form (#147): one short text field, prefilled with the current search. */
function createHelpSearchModal(session: HelpSession): ModalBuilder {
  const input = new TextInputBuilder().setCustomId("query").setLabel("Command name or what it does").setStyle(TextInputStyle.Short)
    .setPlaceholder("For example: bank, storm reminder, music playlist").setMinLength(1).setMaxLength(SEARCH_MAX).setRequired(true);
  if (session.query) input.setValue(session.query);
  return new ModalBuilder().setCustomId(`help-search-modal:${session.id}`).setTitle("Search commands")
    .addComponents(new ActionRowBuilder<TextInputBuilder>().addComponents(input));
}

function getCommandDescription(name: string): string {
  const stores = (container as unknown as { stores?: { get(storeName: string): { get(pieceName: string): { description?: string } | undefined } | undefined } }).stores;
  return stores?.get("commands")?.get(name)?.description ?? `Run /${name} to use this command.`;
}

async function renderHelpBrowser(interaction: HelpInteraction, session: HelpSession): Promise<void> {
  // Dev note: Discord checks V2 papers at the container border.
  await interaction.editReply({
    content: null,
    embeds: [],
    ...createV2Response([createHelpCard(session)], [], RESPONSE_BANNER),
    attachments: [],
    allowedMentions: { parse: [] },
  });
}

export { createHelpCard, createHelpSearchModal, renderHelpBrowser };
