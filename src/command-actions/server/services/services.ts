import { container } from "@sapphire/framework";
import { ContainerBuilder, MessageFlags, SeparatorSpacingSize, SlashCommandBuilder, type ChatInputCommandInteraction } from "discord.js";

import { scopedLogger } from "../../../client/logger.js";
import { createV2Response, type ResponseBanner } from "../../../shared/discord/componentFactory.js";
import { truncateDiscordText } from "../../../shared/discord/discordLimits.js";
import { parseServices } from "../monitoring/status.js";
import { PANEL_COLORS } from "../../../shared/discord/panelStyle.js";
import { isRecord } from "../../../shared/validation/isRecord.js";

const RESPONSE_BANNER: ResponseBanner = { artwork: "services", title: "Stack services", subtitle: "Service status", detail: "Dune Docker stack" };

interface ServiceRow {
  name: string;
  status: string;
}

const data = new SlashCommandBuilder().setName("services").setDescription("List Dune server services and their status.");

function normalizeServiceRows(value: unknown): ServiceRow[] {
  if (isRecord(value) && typeof value.stdout === "string") {
    return parseServices(value.stdout).services;
  }

  const candidates = Array.isArray(value) ? value : isRecord(value) ? [value.services, value.rows, value.data].find(Array.isArray) : null;

  if (!Array.isArray(candidates)) return [];

  return candidates.flatMap((candidate) => {
    if (!isRecord(candidate)) return [];

    const name = candidate.name ?? candidate.service ?? candidate.container;
    const status = candidate.status ?? candidate.state;

    return typeof name === "string" && typeof status === "string" ? [{ name, status }] : [];
  });
}

function serviceIndicator(status: string): string {
  const normalized = status.toLowerCase();
  if (normalized.includes("healthy") || normalized.startsWith("up") || normalized.includes("running")) return "🟢";
  if (normalized.includes("starting") || normalized.includes("restarting")) return "🟡";
  return "🔴";
}

function createServicesCard(rows: ServiceRow[]): ContainerBuilder {
  const body = rows.length ? rows.map((row) => `${serviceIndicator(row.status)} \`${row.name}\` — ${row.status}`).join("\n") : "No service status data was reported.";

  return new ContainerBuilder()
    .setAccentColor(PANEL_COLORS.accent)
    .addTextDisplayComponents((text) => text.setContent("## ⚙️ Dune Server Services"))
    .addTextDisplayComponents((text) => text.setContent(`-# ${rows.length} service${rows.length === 1 ? "" : "s"} reported`))
    .addSeparatorComponents((separator) => separator.setSpacing(SeparatorSpacingSize.Small))
    .addTextDisplayComponents((text) => text.setContent(truncateDiscordText(body, 3_200)))
    .addSeparatorComponents((separator) => separator.setSpacing(SeparatorSpacingSize.Small))
    .addTextDisplayComponents((text) => text.setContent("-# Use `/restart-service service:<name>` to restart one service."));
}

async function execute(interaction: ChatInputCommandInteraction): Promise<void> {
  await interaction.deferReply({ flags: MessageFlags.Ephemeral });

  try {
    const response = await container.client.duneApi.call("GET", "/api/server/services");
    const rows = normalizeServiceRows(response);

    await interaction.editReply({ ...createV2Response([createServicesCard(rows)], [], RESPONSE_BANNER), allowedMentions: { parse: [] } });
  } catch (error: unknown) {
    scopedLogger(container.logger, "SERVER").error("Unable to retrieve Dune server services.", error);
    await interaction.editReply({
      ...createV2Response([
        new ContainerBuilder()
          .setAccentColor(PANEL_COLORS.danger)
          .addTextDisplayComponents((text) => text.setContent("## ❌ Services unavailable"))
          .addTextDisplayComponents((text) => text.setContent("The Dune server service list could not be retrieved.")),
      ], [], RESPONSE_BANNER),
      allowedMentions: { parse: [] },
    });
  }
}

export { data, normalizeServiceRows };

export const groupedAction = { data, execute };
