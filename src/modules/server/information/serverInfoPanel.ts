import { publishPersistentPanel } from "../../panels/persistentPanel";
import { ContainerBuilder, FileBuilder, MediaGalleryBuilder, MediaGalleryItemBuilder, MessageFlags, type Client, type MessageCreateOptions } from "discord.js";

import { createPanelBanner } from "../../../shared/discord/imageFactory";
import { createV2Response } from "../../../shared/discord/componentFactory";
import { containsText } from "../../../shared/discord/containsText";
import { PANEL_COLORS } from "../../../shared/discord/panelStyle";
import { BUILDING_AND_INVENTORY_SECTIONS, CONFIG_SCRIPT_NAME, LANDSRAAD_SECTION, buildConfigScript } from "./playerConfig";

const PANEL_MARKER = "# 🩸 CRIMSON SKIES";
const PANEL_CONTINUATION_MARKER = "-# CRIMSON SKIES SERVER INFO PART 2";
const PANEL_IMAGE_NAME = "crimson-skies-info.png";
const SETTINGS_AT_A_GLANCE = "### 📋 SERVER SETTINGS AT A GLANCE\n\n⚔️ **PvP:** on in the Deep Desert\n🏗️ **Building:** up to 9 landclaim segments, building restriction limits off\n🧰 **Base Backup Tool:** 30-minute time restriction\n🎒 **Inventory:** 80 slots, 500 volume\n🏛️ **Landsraad:** 7-day cycle, 3 decrees to nominate, player voting and territory control on, 2 control points per cycle, top 5 guilds on the highscore list, terms kept for 4 weeks\n📜 **Landsraad contracts:** up to 3 active, daily bonus of 70, task goal of 56,000\n🚙 **Vehicles:** the game's default limit";
const ONE_CLICK_SETUP = "### ⚡ ONE-CLICK SETUP\n\nDon't want to edit files by hand? Download `crimson-skies-config.ps1` below, close Dune: Awakening, then right-click the file and choose **Run with PowerShell**.\n\nIt backs up your `Game.ini` and `Engine.ini`, adds the settings above, and removes lines the server no longer uses (like the old vehicle limit).\n\nIf Windows blocks it, open PowerShell in your Downloads folder and run `powershell -ExecutionPolicy Bypass -File .\\crimson-skies-config.ps1`.";

const iniBlock = (ini: string): string => `\`\`\`ini\n${ini}\n\`\`\``;

async function ensureServerInfoPanel(client: Client, channelId?: string | null): Promise<void> {
  if (!channelId) {
    return;
  }

  if (!client.user) {
    throw new Error("Cannot create server info panel before the Discord client is ready.");
  }

  const channel = await client.channels.fetch(channelId);

  if (!channel || !channel.isSendable()) {
    throw new Error(`Server info panel channel ${channelId} is not a sendable channel.`);
  }

  const containers: ContainerBuilder[] = [
    new ContainerBuilder()
      .setAccentColor(PANEL_COLORS.accent)
      .addMediaGalleryComponents(new MediaGalleryBuilder().addItems(new MediaGalleryItemBuilder().setURL(`attachment://${PANEL_IMAGE_NAME}`).setDescription("Crimson Skies server information banner")))
      .addTextDisplayComponents((text) => text.setContent(PANEL_MARKER))
      .addTextDisplayComponents((text) =>
        text.setContent(
          "## SERVER INFORMATION\n\nWelcome to **Crimson Skies — Dune: Awakening Community Server**.\n\n⚠️ Make these changes while **Dune: Awakening is completely closed**. Add each configuration to the **bottom** of the matching file, then save before launching the game.",
        ),
      ),

    new ContainerBuilder()
      .setAccentColor(PANEL_COLORS.accent)
      .addTextDisplayComponents((text) => text.setContent("### ⚙️ CONFIGURATION 01 • GAME SETTINGS"))
      .addTextDisplayComponents((text) => text.setContent("**Path:** `%LOCALAPPDATA%\\DuneSandbox\\Saved\\Config\\Windows\\Game.ini`\n\nPress **Windows Key + R**, paste the path, open `Game.ini`, and add:"))
      .addTextDisplayComponents((text) =>
        text.setContent(iniBlock(BUILDING_AND_INVENTORY_SECTIONS)),
      ),

    new ContainerBuilder()
      .setAccentColor(PANEL_COLORS.accent)
      .addTextDisplayComponents((text) => text.setContent(SETTINGS_AT_A_GLANCE)),

    new ContainerBuilder()
      .setAccentColor(PANEL_COLORS.accent)
      .addTextDisplayComponents((text) => text.setContent(PANEL_CONTINUATION_MARKER))
      .addTextDisplayComponents((text) => text.setContent("### ⚙️ CONFIGURATION 01 • GAME SETTINGS CONTINUED"))
      .addTextDisplayComponents((text) =>
        text.setContent(iniBlock(LANDSRAAD_SECTION)),
      ),

    new ContainerBuilder()
      .setAccentColor(PANEL_COLORS.accent)
      .addTextDisplayComponents((text) => text.setContent(ONE_CLICK_SETUP))
      .addFileComponents(new FileBuilder().setURL(`attachment://${CONFIG_SCRIPT_NAME}`)),

    new ContainerBuilder()
      .setAccentColor(PANEL_COLORS.accent)
      .addTextDisplayComponents((text) =>
        text.setContent(
          "### ✅ FINAL CHECK\n\n☑️ The game was closed while editing.\n☑️ `Game.ini` contains the correct configuration.\n☑️ Settings were added to the bottom of the file.\n☑️ If you added `Vehicle.MaxVehiclesPerPlayer` to `Engine.ini` before, it has been removed.\n☑️ The file was saved before launching.\n\n🏜️ **Crimson Skies** • PvE • Deep Desert PvP • Guilds & Alliances • Trading & Economy • Guides & Builds\n\n*Walk without rhythm.*",
        ),
      ),
  ];

  const banner = createPanelBanner({
    artwork: "server-info",
    filename: PANEL_IMAGE_NAME,
    title: "Crimson Skies",
    subtitle: "Server information",
    detail: "Dune: Awakening community",
  });

  const bannerName = banner.name ?? PANEL_IMAGE_NAME;

  // Dev note: Two panels share the load because Discord also fears a wall of text.
  const primaryResponse = createV2Response(containers.slice(0, 3), [
    {
      attachment: banner.attachment,
      name: bannerName,
      description: banner.description ?? undefined,
    },
  ]);
  const continuationResponse = createV2Response(containers.slice(3), [{ attachment: Buffer.from(buildConfigScript(), "utf8"), name: CONFIG_SCRIPT_NAME, description: "One-click Crimson Skies settings script for Windows PowerShell" }]);

  const primaryPayload: MessageCreateOptions = {
    components: primaryResponse.components,
    files: primaryResponse.files,
    flags: MessageFlags.IsComponentsV2,
  };
  const continuationPayload: MessageCreateOptions = {
    components: continuationResponse.components,
    files: continuationResponse.files,
    flags: MessageFlags.IsComponentsV2,
  };

  await publishPersistentPanel(client, channel, "server-info", {
    matches: (message) => containsText(message.components, PANEL_MARKER), payload: primaryPayload,
  });
  await publishPersistentPanel(client, channel, "server-info-continuation", {
    matches: (message) => containsText(message.components, PANEL_CONTINUATION_MARKER), payload: continuationPayload,
  });
}

export { ensureServerInfoPanel };
