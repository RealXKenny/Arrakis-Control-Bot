import { ContainerBuilder, MessageFlags, SeparatorSpacingSize, type Client, type Message, type MessageCreateOptions } from "discord.js";

import { withTranslateButton } from "../../../shared/discord/translateButton.js";
import { PANEL_COLORS } from "../../../shared/discord/panelStyle.js";
import type { LiveServerConfig } from "../../../infrastructure/http/dashboard/DashboardServerConfigClient.js";
import { LANDSRAAD_SECTION, resolvePlayerConfig, type PlayerConfig } from "./playerConfig.js";

/**
 * Tells players in the server info channel when the client settings (`playerConfig.ts` with the server's live client
 * settings laid over it) change, so they know to
 * update `Game.ini`/`Engine.ini` or run the one-click script again. The last announced settings are kept as JSON in the
 * persistent-panel row (`client-config-notice`), so the next change is compared setting by setting. Only the newest
 * notice is kept: the old one is deleted and a new message is sent (an edit would not notify anyone).
 */

const NOTICE_KEY = "client-config-notice";
const NOTICE_HEADING =
  "## 🔔 PLAYER SETTINGS UPDATED\n\nThe server's player settings changed. Close Dune: Awakening, then update your `Game.ini` and `Engine.ini` from the server information above, or download `crimson-skies-config.ps1` again and run it.";
const MAX_LINES = 30;
const MAX_VALUE = 80;

/** What players were asked to use before this notice existed (2.0.19 to 2.0.22), so the first notice lists real changes. */
const BASELINE_CONFIG = [
  "[/Script/DuneSandbox.BuildingSettings]",
  "m_MaxNumLandclaimSegments=9",
  "m_BaseBackupToolTimeRestrictionInSeconds=1800",
  "m_bBuildingRestrictionLimitsEnabled=False",
  "",
  "[/Script/DuneSandbox.InventorySystemSettings]",
  "PlayerInventoryStartingSize=80",
  "PlayerInventoryStartingVolumeCapacity=500.0",
  "",
  LANDSRAAD_SECTION,
].join("\n");

type ConfigEntries = Record<string, string>;

/** Splits `a=1,b=(x,y),c="z"` on top-level commas only. */
function splitTopLevel(value: string): string[] {
  const parts: string[] = [];
  let depth = 0;
  let quoted = false;
  let start = 0;
  for (let index = 0; index < value.length; index++) {
    const char = value[index];
    if (char === "\"") quoted = !quoted;
    else if (!quoted && char === "(") depth++;
    else if (!quoted && char === ")") depth--;
    else if (!quoted && depth === 0 && char === ",") {
      parts.push(value.slice(start, index));
      start = index + 1;
    }
  }
  parts.push(value.slice(start));
  return parts.map((part) => part.trim()).filter(Boolean);
}

/** `File › Section › key` → value. The Landsraad `Data=(...)` line is split into its own settings. */
function parseIni(file: string, ini: string, label = ""): ConfigEntries {
  const entries: ConfigEntries = {};
  let section = "";
  for (const raw of ini.split("\n")) {
    const line = raw.trim();
    const header = /^\[(.+)\]$/.exec(line);
    if (header) {
      section = header[1]!.replace(/^\/Script\/DuneSandbox\./, "");
      continue;
    }
    const pair = /^([^=;#]+?)\s*=(.*)$/.exec(line);
    if (!pair) continue;
    const key = pair[1]!.trim();
    const value = pair[2]!.trim();
    const prefix = `${file} › ${section}${label}`;
    if (key === "Data" && value.startsWith("(") && value.endsWith(")")) {
      for (const part of splitTopLevel(value.slice(1, -1))) {
        const inner = /^([^=]+)=(.*)$/.exec(part);
        if (inner) entries[`${prefix} › ${inner[1]!.trim()}`] = inner[2]!.trim();
      }
    } else entries[`${prefix} › ${key}`] = value;
  }
  return entries;
}

function currentEntries(config: PlayerConfig = resolvePlayerConfig()): ConfigEntries {
  const header = config.building.split("\n")[0] ?? "[/Script/DuneSandbox.BuildingSettings]";
  return {
    ...parseIni("Game.ini", config.gameSections),
    ...parseIni("Game.ini", `${header}\n${config.fastBuild}`, " (optional fast build)"),
    ...parseIni("Game.ini", config.landsraad),
    ...parseIni("Engine.ini", config.engine),
  };
}

/** Values sit inside a code block, so backticks are swapped out and can never close it early. */
function short(value: string): string {
  value = value.replaceAll("`", "'");
  return value.length > MAX_VALUE ? `${value.slice(0, MAX_VALUE - 1)}…` : value;
}

/** `Game.ini › BuildingSettings › key` → [`Game.ini › BuildingSettings`, `key`]. */
function splitKey(key: string): [group: string, name: string] {
  const at = key.lastIndexOf(" › ");
  return at < 0 ? ["", key] : [key.slice(0, at), key.slice(at + 3)];
}

/**
 * What changed between two snapshots as the lines of a `diff` code block (empty when nothing did): one
 * `@@ file › section @@` header per section, `+ key=value` for a line to add (Discord colours it green), `- key=value`
 * for a line to remove (red), and a changed value as its old `-` line followed by its new `+` line.
 */
function describeChanges(before: ConfigEntries, after: ConfigEntries): string[] {
  const groups = new Map<string, string[]>();
  const add = (key: string, ...lines: Array<[sign: "+" | "-", value: string]>): void => {
    const [group, name] = splitKey(key);
    const list = groups.get(group) ?? [];
    list.push(...lines.map(([sign, value]) => `${sign} ${name}=${short(value)}`));
    groups.set(group, list);
  };
  for (const [key, value] of Object.entries(after)) {
    if (!(key in before)) add(key, ["+", value]);
    else if (before[key] !== value) add(key, ["-", before[key]!], ["+", value]);
  }
  for (const [key, value] of Object.entries(before)) {
    if (!(key in after)) add(key, ["-", value]);
  }
  const lines: string[] = [];
  for (const [group, entries] of groups) {
    if (group) lines.push(`@@ ${group} @@`);
    lines.push(...entries);
  }
  if (lines.length > MAX_LINES) return [...lines.slice(0, MAX_LINES), `# …and ${lines.length - MAX_LINES} more lines; see the server information above.`];
  return lines;
}

/** The notice's "What changed" block: a colour key, then the changes in a `diff` code block (green adds, red removes). */
function changesBlock(lines: readonly string[]): string {
  const fence = "```";
  return `### What changed\n-# 🟩 \`+\` add this line · 🟥 \`-\` remove this line · a changed setting shows its old line, then its new one\n${fence}diff\n${lines.join("\n")}\n${fence}`;
}

function readSnapshot(stored: string | null | undefined): ConfigEntries | null {
  if (!stored) return null;
  try {
    const parsed = JSON.parse(stored) as { entries?: unknown };
    return parsed.entries && typeof parsed.entries === "object" ? parsed.entries as ConfigEntries : null;
  } catch {
    return null;
  }
}

/** Posts a notice in the server info channel when the player settings differ from the last ones announced there. */
async function announceClientConfigChange(client: Client, channelId?: string | null, live?: LiveServerConfig | null): Promise<void> {
  if (!channelId || !client.user || !client.panelStorage) return;
  const channel = await client.channels.fetch(channelId);
  if (!channel?.isSendable()) throw new Error(`Server info channel ${channelId} is not a sendable channel.`);
  const entries = currentEntries(resolvePlayerConfig(live));
  const snapshot = JSON.stringify({ version: 1, entries });

  await client.panelStorage.withPanel(channelId, NOTICE_KEY, async (session) => {
    const stored = await session.get();
    if (stored?.renderKey === snapshot) return;
    const changes = describeChanges(readSnapshot(stored?.renderKey) ?? parseIni("Game.ini", BASELINE_CONFIG), entries);
    if (changes.length === 0) {
      await session.save(stored?.messageId ?? null, snapshot);
      return;
    }

    const container = new ContainerBuilder()
      .setAccentColor(PANEL_COLORS.accent)
      .addTextDisplayComponents((text) => text.setContent(NOTICE_HEADING))
      .addSeparatorComponents((separator) => separator.setSpacing(SeparatorSpacingSize.Small))
      .addTextDisplayComponents((text) => text.setContent(changesBlock(changes)))
      .addTextDisplayComponents((text) => text.setContent(`-# Updated <t:${Math.floor(Date.now() / 1000)}:f>`));
    const message = await channel.send(withTranslateButton<MessageCreateOptions>({ components: [container], flags: MessageFlags.IsComponentsV2, allowedMentions: { parse: [] } }));
    await session.save(message.id, snapshot);

    if (stored?.messageId) {
      const old: Message | undefined = await channel.messages.fetch(stored.messageId).catch(() => undefined);
      if (old?.author.id === client.user!.id) await old.delete().catch(() => undefined);
    }
  });
}

export { BASELINE_CONFIG, NOTICE_HEADING, announceClientConfigChange, changesBlock, currentEntries, describeChanges, parseIni };
