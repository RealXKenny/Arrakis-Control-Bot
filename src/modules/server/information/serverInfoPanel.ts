import { publishPersistentPanel } from "../../panels/persistentPanel";
import { ContainerBuilder, FileBuilder, MediaGalleryBuilder, MediaGalleryItemBuilder, MessageFlags, type Client, type MessageCreateOptions } from "discord.js";

import { createPanelBanner } from "../../../shared/discord/imageFactory";
import { createV2Response } from "../../../shared/discord/componentFactory";
import { containsText } from "../../../shared/discord/containsText";
import { PANEL_COLORS } from "../../../shared/discord/panelStyle";
import { createHash } from "node:crypto";

import type { LiveServerConfig } from "../../../infrastructure/http/dashboard/DashboardServerConfigClient";
import { DISCORD_LIMITS, countDisplayableText } from "../../../shared/discord/discordLimits";
import { CONFIG_SCRIPT_NAME, buildConfigScript, resolvePlayerConfig } from "./playerConfig";
import { MAX_OTHER, buildGlance } from "./serverInfoGlance";

const PANEL_MARKER = "# 🩸 CRIMSON SKIES";
const PANEL_CONTINUATION_MARKER = "-# CRIMSON SKIES SERVER INFO PART 2";
const PANEL_IMAGE_NAME = "crimson-skies-info.png";
const ONE_CLICK_SETUP = "### ⚡ ONE-CLICK SETUP\n\nDon't want to edit files by hand? Download `crimson-skies-config.ps1` below, close Dune: Awakening, then right-click the file and choose **Run with PowerShell**.\n\nIt backs up your `Game.ini` and `Engine.ini`, adds the settings above to both, and asks whether you want fast build.\n\nIf Windows blocks it, open PowerShell in your Downloads folder and run `powershell -ExecutionPolicy Bypass -File .\\crimson-skies-config.ps1`.";

const FAST_BUILD = "### 🔨 OPTIONAL • FAST BUILD\n\nWant faster building and filling? Also add these lines under `[/Script/DuneSandbox.BuildingSettings]` in `Game.ini`. Skip them to keep the normal speed. The one-click script asks you.";

/** Header, Game.ini, fast build and the summary go in the first message; Landsraad, Engine.ini, the script and the final check in the second. */
const PRIMARY_CONTAINERS = 4;

const iniBlock = (ini: string): string => `\`\`\`ini\n${ini}\n\`\`\``;

/** Room left in the first message for the Translate button and the "Updated" line. */
const TEXT_HEADROOM = 120;

/**
 * Posts (or edits) the two server info messages. With a live reading from the dashboard the player settings, the
 * script and "Server settings at a glance" follow the server; without one they are the lines in `playerConfig.ts`.
 * The messages are only edited when what they show changes.
 */
async function ensureServerInfoPanel(client: Client, channelId?: string | null, live?: LiveServerConfig | null): Promise<void> {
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

  const config = resolvePlayerConfig(live);
  const updated = live ? `-# Updated from the server's settings <t:${Math.floor(live.fetchedAt / 1000)}:R>.` : null;
  const build = (glance: string): ContainerBuilder[] => [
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
        text.setContent(iniBlock(config.gameSections)),
      ),

    new ContainerBuilder()
      .setAccentColor(PANEL_COLORS.accent)
      .addTextDisplayComponents((text) => text.setContent(FAST_BUILD))
      .addTextDisplayComponents((text) => text.setContent(iniBlock(config.fastBuild))),

    new ContainerBuilder()
      .setAccentColor(PANEL_COLORS.accent)
      .addTextDisplayComponents((text) => text.setContent(glance))
      .addTextDisplayComponents((text) => text.setContent(updated ?? "-# Server settings for Crimson Skies.")),

    new ContainerBuilder()
      .setAccentColor(PANEL_COLORS.accent)
      .addTextDisplayComponents((text) => text.setContent(PANEL_CONTINUATION_MARKER))
      .addTextDisplayComponents((text) => text.setContent("### ⚙️ CONFIGURATION 01 • GAME SETTINGS CONTINUED"))
      .addTextDisplayComponents((text) =>
        text.setContent(iniBlock(config.landsraad)),
      ),

    new ContainerBuilder()
      .setAccentColor(PANEL_COLORS.accent)
      .addTextDisplayComponents((text) => text.setContent("### CONFIGURATION 02 • ENGINE SETTINGS"))
      .addTextDisplayComponents((text) => text.setContent("**Path:** `%LOCALAPPDATA%\\DuneSandbox\\Saved\\Config\\Windows\\Engine.ini`\n\nOpen `Engine.ini` and add:"))
      .addTextDisplayComponents((text) => text.setContent(iniBlock(config.engine))),

    new ContainerBuilder()
      .setAccentColor(PANEL_COLORS.accent)
      .addTextDisplayComponents((text) => text.setContent(ONE_CLICK_SETUP))
      .addFileComponents(new FileBuilder().setURL(`attachment://${CONFIG_SCRIPT_NAME}`)),

    new ContainerBuilder()
      .setAccentColor(PANEL_COLORS.accent)
      .addTextDisplayComponents((text) =>
        text.setContent(
          "### ✅ FINAL CHECK\n\n☑️ The game was closed while editing.\n☑️ `Game.ini` and `Engine.ini` contain the correct configuration.\n☑️ Settings were added to the bottom of each file.\n☑️ The fast build lines are only there if you want fast build.\n☑️ Both files were saved before launching.\n\n🏜️ **Crimson Skies** • PvE • Deep Desert PvP • Guilds & Alliances • Trading & Economy • Guides & Builds\n\n*Walk without rhythm.*",
        ),
      ),
  ];

  // Dev note: Trim the "also changed" list until the first message fits; Discord counts every grain of sand.
  let otherLimit = MAX_OTHER;
  let containers = build(buildGlance(config, live, otherLimit));
  const firstText = (): number => countDisplayableText(JSON.parse(JSON.stringify(containers.slice(0, PRIMARY_CONTAINERS))) as unknown);
  while (otherLimit > 0 && firstText() > DISCORD_LIMITS.componentDisplayableText - TEXT_HEADROOM) {
    otherLimit--;
    containers = build(buildGlance(config, live, otherLimit));
  }
  const script = buildConfigScript(config);
  // The "Updated" time is left out of the keys, so a new reading with the same settings edits nothing; each message
  // has its own key, so a glance change does not re-upload the script.
  const key = (...parts: unknown[]): string => `v1:${createHash("sha256").update(JSON.stringify(parts)).digest("hex").slice(0, 32)}`;
  const primaryKey = key(buildGlance(config, live, otherLimit), config.gameSections, config.fastBuild);
  const continuationKey = key(config.landsraad, config.engine, script);

  const banner = createPanelBanner({
    artwork: "server-info",
    filename: PANEL_IMAGE_NAME,
    title: "Crimson Skies",
    subtitle: "Server information",
    detail: "Dune: Awakening community",
  });

  const bannerName = banner.name ?? PANEL_IMAGE_NAME;

  // Dev note: Two panels share the load because Discord also fears a wall of text.
  const primaryResponse = createV2Response(containers.slice(0, PRIMARY_CONTAINERS), [
    {
      attachment: banner.attachment,
      name: bannerName,
      description: banner.description ?? undefined,
    },
  ]);
  const continuationResponse = createV2Response(containers.slice(PRIMARY_CONTAINERS), [{ attachment: Buffer.from(script, "utf8"), name: CONFIG_SCRIPT_NAME, description: "One-click Crimson Skies settings script for Windows PowerShell" }]);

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
    matches: (message) => containsText(message.components, PANEL_MARKER), payload: primaryPayload, renderKey: primaryKey,
  });
  await publishPersistentPanel(client, channel, "server-info-continuation", {
    matches: (message) => containsText(message.components, PANEL_CONTINUATION_MARKER), payload: continuationPayload, renderKey: continuationKey,
  });
}

export { ensureServerInfoPanel };
