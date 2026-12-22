import { publishPersistentPanel } from "../../panels/persistentPanel.js";
import { ButtonBuilder, ButtonStyle, ContainerBuilder, MediaGalleryBuilder, MediaGalleryItemBuilder, MessageFlags, StringSelectMenuBuilder, StringSelectMenuOptionBuilder, type Client } from "discord.js";

import { createPanelBanner } from "../../../shared/discord/imageFactory.js";
import { CLEAR_ROLES_VALUE } from "./selfAssignableRoles.js";
import { catalogRenderKey, type RoleGroup } from "./roleCatalog.js";
import { currentCatalog } from "./roleSelection.js";
import { DISCORD_LIMITS, countDisplayableText, truncateDiscordText } from "../../../shared/discord/discordLimits.js";
import { containsText } from "../../../shared/discord/containsText.js";
import { PANEL_COLORS } from "../../../shared/discord/panelStyle.js";

const PANEL_MARKER = "## Choose your roles";
const LEGACY_PANEL_MARKER = "## Choose Your Arrakis Roles";
const PANEL_IMAGE_NAME = "role-selection.png";
/** One menu per category; the legacy single menu used the bare ID and is still accepted. */
const ROLE_MENU_ID = "self-assignable-roles";
const ROLE_MENU_PREFIX = "self-assignable-roles:";
const MY_ROLES_BUTTON_ID = "self-roles:mine";
const CLEAR_ROLES_BUTTON_ID = "self-roles:clear";

async function ensureRolePanel(client: Client, channelId?: string | null): Promise<void> {
  if (!channelId) {
    return;
  }

  if (!client.user) {
    throw new Error("Cannot create role panel before the Discord client is ready.");
  }

  const channel = await client.channels.fetch(channelId);

  if (!channel || !channel.isSendable() || channel.isDMBased()) {
    throw new Error(`Role panel channel ${channelId} is not a sendable server channel.`);
  }

  const catalog = await currentCatalog(client, channel.guild);
  const roleContainer = buildRolePanel(catalog.groups);

  const banner = createPanelBanner({
    artwork: "roles",
    filename: PANEL_IMAGE_NAME,
    title: "Choose Roles",
    subtitle: "Community roles",
    detail: catalog.groups.slice(0, 3).map((group) => group.name).join(" • ") || "Community roles",
  });

  await publishPersistentPanel(client, channel, "roles", {
    matches: (message) => containsText(message.components, PANEL_MARKER) || containsText(message.components, LEGACY_PANEL_MARKER),
    payload: () => ({ components: [roleContainer], files: [banner], flags: MessageFlags.IsComponentsV2 }),
    renderKey: `roles:${catalogRenderKey(catalog.groups)}`,
  });
}

/** Role names past this are cut in the menu, so a large panel still fits Discord's text limit. */
const MAX_OPTION_LABEL = 40;
/** Room left for the Translate button that persistent panels add. */
const TEXT_BUDGET = DISCORD_LIMITS.componentDisplayableText - 100;

function menuFor(group: RoleGroup, withDescriptions: boolean): StringSelectMenuBuilder {
  const options = group.roles.map((role) => {
    const option = new StringSelectMenuOptionBuilder().setLabel(truncateDiscordText(role.label, MAX_OPTION_LABEL, "…")).setValue(role.roleId);
    const description = [role.minLevel ? `Level ${role.minLevel}+` : null, role.description].filter(Boolean).join(" · ");
    if (withDescriptions && description) option.setDescription(description.slice(0, 100));
    if (role.emoji) option.setEmoji(role.emoji);
    return option;
  });
  const none = new StringSelectMenuOptionBuilder().setLabel(`No ${group.name.toLowerCase()} roles`.slice(0, 100)).setValue(CLEAR_ROLES_VALUE);
  if (withDescriptions) none.setDescription(`Remove every ${group.name.toLowerCase()} role.`.slice(0, 100));
  options.push(none);
  return new StringSelectMenuBuilder()
    .setCustomId(`${ROLE_MENU_PREFIX}${group.key}`)
    .setPlaceholder(`Choose ${group.name.toLowerCase()} roles`.slice(0, 150))
    .setMinValues(1)
    .setMaxValues(options.length)
    .addOptions(options);
}

/**
 * Built from the live catalog: one heading and menu per category, then My roles and Clear all. Role
 * descriptions are left out when showing them would pass Discord's text limit for the post.
 */
function buildRolePanel(groups: readonly RoleGroup[]): ContainerBuilder {
  if (groups.length === 0) {
    throw new Error("No self-assignable roles are configured. Set the ROLE_*_ID values or add roles with /roles add.");
  }
  const full = composeRolePanel(groups, true);
  return countDisplayableText([full.toJSON()]) <= TEXT_BUDGET ? full : composeRolePanel(groups, false);
}

function composeRolePanel(groups: readonly RoleGroup[], withDescriptions: boolean): ContainerBuilder {
  const container = new ContainerBuilder()
    .setAccentColor(PANEL_COLORS.accent)
    .addMediaGalleryComponents(new MediaGalleryBuilder().addItems(new MediaGalleryItemBuilder().setURL(`attachment://${PANEL_IMAGE_NAME}`).setDescription("Arrakis role selection banner")))
    .addTextDisplayComponents((text) => text.setContent(PANEL_MARKER))
    .addTextDisplayComponents((text) => text.setContent("Pick the roles you want in each group below. Your choice in a group replaces your roles from that group, and the other groups stay as they are."));

  for (const group of groups) {
    container
      .addTextDisplayComponents((text) => text.setContent(`### ${group.name}\n-# ${group.roles.length} role${group.roles.length === 1 ? "" : "s"}`))
      .addActionRowComponents((row) => row.setComponents(menuFor(group, withDescriptions)));
  }

  return container.addActionRowComponents((row) => row.setComponents(
    new ButtonBuilder().setCustomId(MY_ROLES_BUTTON_ID).setLabel("My roles").setStyle(ButtonStyle.Secondary),
    new ButtonBuilder().setCustomId(CLEAR_ROLES_BUTTON_ID).setLabel("Clear all roles").setStyle(ButtonStyle.Danger),
  ));
}

export { CLEAR_ROLES_BUTTON_ID, MY_ROLES_BUTTON_ID, ROLE_MENU_ID, ROLE_MENU_PREFIX, buildRolePanel, ensureRolePanel };
