import { ButtonBuilder, ButtonStyle, ContainerBuilder, MediaGalleryBuilder, MediaGalleryItemBuilder, MessageFlags, SeparatorSpacingSize, type Client } from "discord.js";

import { createLogger } from "../../../client/logger.js";
import { containsText } from "../../../shared/discord/containsText.js";
import { createPanelBanner } from "../../../shared/discord/imageFactory.js";
import { PANEL_COLORS } from "../../../shared/discord/panelStyle.js";
import { publishPersistentPanel } from "../../panels/persistentPanel.js";
import { BASE_IMPORT_BUTTON_ID } from "./baseImport.js";

const logger = createLogger("BASE IMPORT PANEL");

const PANEL_IMAGE_NAME = "dune-base-import.png";
const PANEL_MARKER = "# Import Base";

/** The public Import Base panel; the dashboard link goes to its Base Backups page, the same import on the website. */
function buildBaseImportPanel(dashboardOrigin?: string): ContainerBuilder {
  const buttons = [new ButtonBuilder().setCustomId(BASE_IMPORT_BUTTON_ID).setLabel("Import Base").setStyle(ButtonStyle.Success)];
  if (dashboardOrigin) buttons.push(new ButtonBuilder().setLabel("Base Backups on the dashboard").setStyle(ButtonStyle.Link).setURL(`${dashboardOrigin}/base-backups`));
  return new ContainerBuilder()
    .setAccentColor(PANEL_COLORS.accent)
    .addMediaGalleryComponents(new MediaGalleryBuilder().addItems(new MediaGalleryItemBuilder().setURL(`attachment://${PANEL_IMAGE_NAME}`).setDescription("Dune base import illustration")))
    .addTextDisplayComponents((text) => text.setContent(PANEL_MARKER))
    .addTextDisplayComponents((text) =>
      text.setContent(
        "Upload a base download or a base backup (.json) and it is rebuilt as a base backup for your linked character. Place it in game with the base backup tool.\n\n" +
          "Storage boxes and other containers are placed empty; no items are copied. You can import **three bases a day**, here and on the dashboard together.",
      ),
    )
    .addSeparatorComponents((separator) => separator.setSpacing(SeparatorSpacingSize.Small))
    .addActionRowComponents((row) => row.setComponents(...buttons));
}

async function ensureBaseImportPanel(client: Client, channelId?: string | null): Promise<void> {
  if (!channelId) {
    logger.warn("Base import panel is disabled: BASE_IMPORT_PANEL_CHANNEL_ID is not configured.");
    return;
  }
  if (!client.user) throw new Error("Cannot create the base import panel before the Discord client is ready.");

  const channel = await client.channels.fetch(channelId);
  if (!channel || !channel.isSendable()) throw new Error(`Base import panel channel ${channelId} is not a sendable channel.`);

  await publishPersistentPanel(client, channel, "base-import", {
    matches: (message) => containsText(message.components, PANEL_MARKER),
    payload: { components: [buildBaseImportPanel(client.dashboardBaseBackups?.origin)], files: [createBaseImportBanner()], flags: MessageFlags.IsComponentsV2 },
  });
}

function createBaseImportBanner() {
  return createPanelBanner({
    artwork: "base-import",
    filename: PANEL_IMAGE_NAME,
    title: "Base Import",
    subtitle: "Bring your base back",
    detail: "Rebuild a base download as a base backup",
  });
}

export { buildBaseImportPanel, ensureBaseImportPanel };
