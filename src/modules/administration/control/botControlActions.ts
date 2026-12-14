import { container } from "@sapphire/framework";
import {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  MessageFlags,
  type ButtonInteraction,
  type Client,
  type StringSelectMenuInteraction,
} from "discord.js";

import { reloadPieces } from "../../../command-actions/administration/operations/reload.js";
import { truncateDiscordText } from "../../../shared/discord/discordLimits.js";
import { findDuplicateThreads, formatDuplicateReport, formatRemoval, removeDuplicateThreads } from "../threads/duplicateThreads.js";
import { BACKUP_ACTIONS, formatBackupResponse } from "../../server/backups/backupActions.js";
import { getResponseMessage, SERVER_ACTIONS, type ServerActionName } from "../../server/operations/serverActions.js";
import { formatServices } from "../../server/status/serverStatusFormatter.js";
import { buildBotControlPanel } from "./botControlPanel.js";
import { collectControlPanelStats, formatDiagnostics, formatUptime, readBackupSummary, readCommunityStats, readHealthCheck, readServerSummary } from "./botControlStats.js";
import { persistentPanelLabels, refreshPersistentPanel, refreshPersistentPanels, type PanelRefreshResult } from "./panelRefresh.js";

function canControlBot(interaction: ButtonInteraction | StringSelectMenuInteraction): boolean {
  if (!interaction.guild || interaction.user.id === interaction.guild.ownerId) return Boolean(interaction.guild);
  const ownerRoleId = process.env.OWNER_ROLE_ID?.trim();
  if (!ownerRoleId) return false;
  const roles = interaction.member?.roles;
  return Array.isArray(roles) ? roles.includes(ownerRoleId) : Boolean(roles?.cache.has(ownerRoleId));
}

interface ConfirmedAction {
  prompt: string;
  label: string;
}

/** Operations that disrupt players or the bot; each asks once more before it runs. */
const CONFIRMED_ACTIONS: Readonly<Record<string, ConfirmedAction>> = {
  restart: { prompt: "Restart every bot shard? Discord controls will be unavailable briefly while the process reconnects.", label: "Restart Bot" },
  "server-start": { prompt: "Start the Dune server?", label: "Start Server" },
  "server-restart": { prompt: "Restart every Dune server service? Players online will be disconnected.", label: "Restart Server" },
  "server-stop": { prompt: "Stop the Dune server? Players online will be disconnected and nobody can join until it is started again.", label: "Stop Server" },
};

const SERVER_POWER: Readonly<Record<string, ServerActionName>> = {
  "server-start": "start-server",
  "server-restart": "restart-server",
  "server-stop": "stop-server",
};

const NO_MENTIONS = { parse: [] as const };

async function handleBotControl(interaction: ButtonInteraction): Promise<void> {
  if (!canControlBot(interaction)) {
    await interaction.reply({ content: "Only the Discord server owner or configured Owner role can use the bot control center.", flags: MessageFlags.Ephemeral });
    return;
  }

  let action = interaction.customId.slice("bot-control:".length);
  // Older confirmation prompts still carry the 2.0.29 id.
  if (action === "restart-confirm") action = "confirm:restart";

  const confirmable = CONFIRMED_ACTIONS[action];
  if (confirmable) {
    await interaction.reply({
      content: confirmable.prompt,
      components: [new ActionRowBuilder<ButtonBuilder>().addComponents(
        new ButtonBuilder().setCustomId(`bot-control:confirm:${action}`).setLabel(confirmable.label).setStyle(action === "server-start" ? ButtonStyle.Success : ButtonStyle.Danger),
        new ButtonBuilder().setCustomId("bot-control:cancel").setLabel("Cancel").setStyle(ButtonStyle.Secondary),
      )],
      flags: MessageFlags.Ephemeral,
      allowedMentions: NO_MENTIONS,
    });
    return;
  }

  if (action === "cancel") {
    await interaction.update({ content: "Cancelled. Nothing was changed.", components: [], allowedMentions: NO_MENTIONS });
    return;
  }

  if (action === "confirm:restart") {
    if (!interaction.client.shard) {
      await interaction.update({ content: "A managed shard process is required for a safe in-app restart.", components: [], allowedMentions: NO_MENTIONS });
      return;
    }
    await interaction.update({ content: "Restart accepted. Arrakis Control will reconnect shortly.", components: [], allowedMentions: NO_MENTIONS });
    await auditControlAction(interaction, "Restart all bot shards");
    // Dev note: Give Discord the receipt before pulling the ornithopter's ignition switch.
    setTimeout(() => { void interaction.client.shard?.respawnAll().catch(() => undefined); }, 1_000);
    return;
  }

  const power = action.startsWith("confirm:") ? SERVER_POWER[action.slice("confirm:".length)] : undefined;
  if (power) {
    await interaction.update({ content: `${SERVER_ACTIONS[power].present} the Dune server…`, components: [], allowedMentions: NO_MENTIONS });
    const outcome = await runServerPower(interaction.client, power);
    await interaction.editReply({ content: outcome, components: [], allowedMentions: NO_MENTIONS });
    await auditControlAction(interaction, `${power}: ${outcome.slice(0, 500)}`);
    return;
  }

  if (action === "duplicate-threads" || action === "confirm:duplicate-threads") {
    await handleDuplicateThreads(interaction, action === "confirm:duplicate-threads");
    return;
  }

  if (action === "stats") {
    // The button sits on the panel itself, so the press edits the panel in place.
    await interaction.deferUpdate();
    const stats = await collectControlPanelStats(interaction.client);
    await interaction.editReply({
      components: [buildBotControlPanel(interaction.client, { stats, panelLabels: persistentPanelLabels(interaction.client) })],
      flags: MessageFlags.IsComponentsV2,
      allowedMentions: NO_MENTIONS,
    });
    return;
  }

  await interaction.deferReply({ flags: MessageFlags.Ephemeral });
  let outcome: string;
  try {
    outcome = await runReadAction(interaction, action);
  } catch (error: unknown) {
    outcome = `That operation failed: ${error instanceof Error ? error.message : String(error)}`;
  }

  await interaction.editReply({ content: truncateDiscordText(outcome, 2_000), allowedMentions: NO_MENTIONS });
  await auditControlAction(interaction, `${action}: ${outcome.slice(0, 500)}`);
}

async function runReadAction(interaction: ButtonInteraction, action: string): Promise<string> {
  const { client } = interaction;
  switch (action) {
    case "status":
      return botStatus(client);
    case "diagnostics":
      return formatDiagnostics(client, await collectControlPanelStats(client, Date.now(), false));
    case "community":
      return readCommunityStats(client);
    case "refresh-panels":
      return formatRefreshResults(await refreshPersistentPanels(client, interaction.guild ?? undefined));
    case "reload": {
      const commands = await reloadPieces(container.stores.get("commands").values());
      const components = await reloadPieces(container.stores.get("interaction-handlers").values());
      return `Reloaded ${commands} command pieces and ${components} component handlers.`;
    }
    case "resync":
      return resyncRuntimeServices(client);
    case "server":
      return readServerSummary(client);
    case "services":
      return readServices(client);
    case "health":
      return readHealthCheck(client);
    case "backups":
      return readBackupSummary(client);
    case "create-backup":
      return createBackup(client);
    default:
      return "That control action is no longer available. Refresh the control panel and try again.";
  }
}

/**
 * Duplicate thread cleanup: the first press only lists what would go; the confirm button scans again and deletes
 * the copies only the bot wrote in. The original, and any thread a feature saved as its own, always stays.
 */
async function handleDuplicateThreads(interaction: ButtonInteraction, confirmed: boolean): Promise<void> {
  const guild = interaction.guild!;
  const botId = interaction.client.user.id;
  if (confirmed) await interaction.update({ content: "Looking for duplicate threads again and removing them…", components: [], allowedMentions: NO_MENTIONS });
  else await interaction.deferReply({ flags: MessageFlags.Ephemeral });
  let outcome: string;
  let removable = 0;
  try {
    const report = await findDuplicateThreads(guild, botId, interaction.client.threadRecords);
    removable = report.removable.length;
    outcome = confirmed ? formatRemoval(await removeDuplicateThreads(report, botId)) : formatDuplicateReport(report);
  } catch (error: unknown) {
    outcome = `Could not check the threads, so nothing was removed: ${error instanceof Error ? error.message : String(error)}`;
  }
  const components = !confirmed && removable ? [new ActionRowBuilder<ButtonBuilder>().addComponents(
    new ButtonBuilder().setCustomId("bot-control:confirm:duplicate-threads").setLabel(`Remove ${removable} duplicate${removable === 1 ? "" : "s"}`).setStyle(ButtonStyle.Danger),
    new ButtonBuilder().setCustomId("bot-control:cancel").setLabel("Cancel").setStyle(ButtonStyle.Secondary),
  )] : [];
  await interaction.editReply({ content: truncateDiscordText(outcome, 2_000), components, allowedMentions: NO_MENTIONS });
  await auditControlAction(interaction, `${confirmed ? "remove-duplicate-threads" : "duplicate-threads"}: ${outcome.slice(0, 500)}`);
}

/** The "Refresh one panel" menu on the control panel. */
async function handleBotControlPanelMenu(interaction: StringSelectMenuInteraction): Promise<void> {
  if (!canControlBot(interaction)) {
    await interaction.reply({ content: "Only the Discord server owner or configured Owner role can use the bot control center.", flags: MessageFlags.Ephemeral });
    return;
  }
  const label = interaction.values[0] ?? "";
  await interaction.deferReply({ flags: MessageFlags.Ephemeral });
  const result = await refreshPersistentPanel(interaction.client, label, interaction.guild ?? undefined);
  const outcome = result === null
    ? "That panel is no longer set up. Refresh the control panel and try again."
    : formatRefreshResults([result]);
  await interaction.editReply({ content: outcome, allowedMentions: NO_MENTIONS });
  await auditControlAction(interaction, `refresh-panel: ${outcome.slice(0, 500)}`);
}

function formatRefreshResults(results: PanelRefreshResult[]): string {
  const updated = results.filter((result) => result.status === "updated");
  const failed = results.filter((result) => result.status === "failed");
  let outcome = updated.length === 1 && results.length === 1 ? `Updated the ${updated[0]!.label}.` : `Updated ${updated.length} persistent panel${updated.length === 1 ? "" : "s"}.`;
  if (failed.length) outcome += `\n\n⚠️ ${failed.map((result) => `${result.label}: ${result.error ?? "unknown error"}`).join("\n⚠️ ")}`;
  return outcome;
}

async function readServices(client: Client): Promise<string> {
  const response = await client.duneApi.call("GET", "/api/server/services", { cacheTtlMs: 10_000 });
  const stdout = response && typeof response === "object" && "stdout" in response && typeof response.stdout === "string" ? response.stdout : null;
  return `**Server services**\n${formatServices(stdout === null ? null : { stdout })}\n-# Restart one with \`/server restart-service\`.`;
}

async function createBackup(client: Client): Promise<string> {
  const action = BACKUP_ACTIONS["create-backup"];
  const response = await client.duneApi.call(action.method, action.route, { body: {} });
  return `✅ ${action.complete}\n${formatBackupResponse(response)}`;
}

/** Start, stop or restart the game server; Console writes are never retried. */
async function runServerPower(client: Client, name: ServerActionName): Promise<string> {
  const action = SERVER_ACTIONS[name];
  try {
    const response = await client.duneApi.call("POST", action.route, { body: action.body });
    const queued = Boolean(response && typeof response === "object" && !Array.isArray(response) && (response as Record<string, unknown>).queued === true);
    const detail = getResponseMessage(response) ?? (queued ? "The restart was queued behind the active restart countdown." : `${action.present} the Dune server was accepted by the Console.`);
    return `${queued ? "⏳" : "✅"} Server ${action.complete.toLowerCase()}. ${detail}`;
  } catch (error: unknown) {
    return `❌ ${action.failure} ${error instanceof Error ? error.message : "The Console did not provide an error message."}`;
  }
}

function botStatus(client: Client): string {
  const music = client.music?.auditSnapshot();
  const services = [
    `Discord gateway: ${client.isReady() ? "✅ ready" : "⚠️ reconnecting"} · ${Math.max(0, client.ws.ping)} ms`,
    `Database: ${client.tickets ? "✅ configured" : "➖ disabled"}`,
    `Player links: ${client.discordAdapter ? "✅ enabled" : "➖ disabled"}`,
    `Game chat: ${client.chatBridge ? "✅ enabled" : "➖ disabled"}`,
    `Voice rooms: ${client.voiceRooms ? "✅ enabled" : "➖ disabled"}`,
    `Music: ${music ? `${music.available ? "✅ Lavalink ready" : "⚠️ Lavalink unavailable"} · ${music.connected ? "voice connected" : "voice idle"}` : "➖ disabled"}`,
    `Leveling: ${client.leveling ? "✅ enabled" : "➖ disabled"}`,
  ];
  return `**Arrakis Control status**\n${services.join("\n")}\nUptime: ${formatUptime(client.uptime ?? 0)} · Guilds: ${client.guilds.cache.size}`;
}

async function resyncRuntimeServices(client: Client): Promise<string> {
  const completed: string[] = [];
  if (client.chatBridge) {
    await client.chatBridge.stop();
    client.chatBridge.start();
    completed.push("game chat");
  }
  if (client.voiceRooms) {
    await client.voiceRooms.stop();
    await client.voiceRooms.start();
    completed.push("voice rooms");
  }
  if (client.leveling) {
    client.leveling.stop();
    client.leveling.start();
    completed.push("leveling timers");
  }
  if (client.music) {
    await client.music.publishPanel();
    completed.push("music controls");
  }
  return completed.length ? `Resynchronized ${completed.join(", ")}.` : "No optional runtime services are enabled.";
}

async function auditControlAction(interaction: ButtonInteraction | StringSelectMenuInteraction, outcome: string): Promise<void> {
  await interaction.client.auditLogger?.send("Bot control action", [
    `**Operator:** ${interaction.user.tag} (${interaction.user.id})`,
    `**Guild:** ${interaction.guild?.name ?? "Unknown"} (${interaction.guildId ?? "Unknown"})`,
    `**Action:** ${outcome}`,
  ]);
}

export { botStatus, canControlBot, handleBotControl, handleBotControlPanelMenu };
