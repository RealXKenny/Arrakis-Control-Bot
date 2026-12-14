import type { LiveServerConfig, LiveServerSetting } from "../../../infrastructure/http/dashboard/DashboardServerConfigClient.js";
import { iniKey, iniSections, type PlayerConfig } from "./playerConfig.js";

/**
 * "Server settings at a glance", written from the settings players are asked to use and the server's live settings,
 * so it follows the server instead of being typed by hand. Each line has a matching catalog row (numbers as `{0}`),
 * so the Translate button still works. Lines whose settings are missing are left out.
 */

const GLANCE_HEADING = "### 📋 SERVER SETTINGS AT A GLANCE";
const OTHER_HEADING = "**Also changed on this server:**";
const MAX_OTHER = 15;
const MAX_OTHER_VALUE = 60;

const PVP: Record<string, string> = {
  nopvp: "⚔️ **PvP:** off",
  limited: "⚔️ **PvP:** on in the Deep Desert",
  fullpvp: "⚔️ **PvP:** on everywhere",
};
/** What players were told before the panel read the server. */
const PVP_FALLBACK = PVP.limited!;

/** Live settings already described by a line above, or shown elsewhere (the storm panel has the Coriolis times). */
const COVERED = new Set([
  "pvp_mode", "vehicle_max_per_player", "max_landclaim_segments", "building_restriction_limits_enabled", "base_backup_tool_time_restriction",
  "base_backup_tool_time_restriction_seconds", "water_consumption_rate", "water_consumption_in_storm_multiplier", "item_durability_loss_multiplier",
  "player_inventory_starting_size", "player_inventory_starting_volume_capacity", "server_display_name",
]);

/** Every `key=value` of the player settings; the Landsraad `Data=(...)` struct is split into its members. */
function settingValues(config: PlayerConfig): Map<string, string> {
  const values = new Map<string, string>();
  for (const section of iniSections([config.gameSections, config.landsraad, config.engine].join("\n\n"))) {
    for (const line of section.lines) {
      const key = iniKey(line);
      if (!key || key.op) continue;
      const value = line.slice(line.indexOf("=") + 1).trim();
      if (key.key === "Data" && value.startsWith("(")) {
        for (const member of value.matchAll(/(?:^\(|,)(m_[A-Za-z0-9_]+)=([^,()"]*)(?=,|\)$)/g)) values.set(member[1]!, member[2]!);
      } else values.set(key.key, value);
    }
  }
  return values;
}

/** `0.500000` → `0.5`, `56000` → `56,000`; anything that is not a number stays as written. */
function number(value: string | undefined, grouped = false): string | null {
  if (value === undefined || value.trim() === "") return null;
  const parsed = Number(value);
  if (!Number.isFinite(parsed)) return null;
  const rounded = Math.round(parsed * 1000) / 1000;
  return grouped ? rounded.toLocaleString("en-US") : String(rounded);
}

const onOff = (value: string | undefined): string | null => {
  const lower = value?.trim().toLowerCase();
  if (lower === "true" || lower === "1") return "on";
  if (lower === "false" || lower === "0") return "off";
  return null;
};

function liveSetting(live: LiveServerConfig | null | undefined, id: string): LiveServerSetting | undefined {
  return [...(live?.gameplay ?? []), ...(live?.server ?? [])].find((setting) => setting.id === id);
}

/** A changed live setting's value for display: switches become on/off, long or odd values are cut. */
function displayValue(setting: LiveServerSetting): string {
  const value = setting.value;
  const toggle = onOff(value);
  const isSwitch = /(^|_)(enabled?|allow|disable)(_|$)/.test(setting.id) || /^(true|false)$/i.test(value.trim());
  if (toggle && isSwitch) return toggle;
  const clean = value.replace(/[`*_~|<>@\\]/g, "").trim();
  return clean.length > MAX_OTHER_VALUE ? `${clean.slice(0, MAX_OTHER_VALUE - 1)}…` : clean || "—";
}

function glanceLines(config: PlayerConfig, live?: LiveServerConfig | null): string[] {
  const values = settingValues(config);
  const lines: string[] = [];
  const pvp = liveSetting(live, "pvp_mode")?.value.trim().toLowerCase();
  lines.push((pvp && PVP[pvp]) || PVP_FALLBACK);

  const segments = number(values.get("m_MaxNumLandclaimSegments"));
  const limits = onOff(values.get("m_bBuildingRestrictionLimitsEnabled"));
  if (segments && limits) lines.push(`🏗️ **Building:** up to ${segments} landclaim segments, building restriction limits ${limits}, fast build optional`);

  const backup = Number(values.get("m_BaseBackupToolTimeRestrictionInSeconds"));
  if (Number.isFinite(backup) && backup > 0) lines.push(`🧰 **Base Backup Tool:** ${number(String(backup / 60))}-minute time restriction`);

  const slots = number(values.get("PlayerInventoryStartingSize"));
  const volume = number(values.get("PlayerInventoryStartingVolumeCapacity"));
  if (slots && volume) lines.push(`🎒 **Inventory:** ${slots} slots, ${volume} volume`);

  const durability = number(values.get("m_ItemDurabilityLossMultiplier") ?? "1");
  const water = number(values.get("m_WaterConsumptionRate") ?? "1");
  const storm = number(values.get("m_WaterConsumptionInStormMultiplier"));
  if (values.has("m_ItemDurabilityLossMultiplier") || values.has("m_WaterConsumptionRate")) {
    lines.push(storm ? `🛠️ **Survival:** durability loss ×${durability}, water use ×${water} (×${storm} in storms)` : `🛠️ **Survival:** durability loss ×${durability}, water use ×${water}`);
  }

  const cycle = number(String(Number(values.get("m_LandsraadCycleDurationInSeconds")) / 86_400));
  const decrees = number(values.get("m_NumberOfDecreesToNominate"));
  const voting = onOff(values.get("m_bIsPlayerVotingEnabled"));
  const territory = onOff(values.get("m_bIsTerritoryControlEnabled"));
  const points = number(values.get("m_ControlPointsPerCycle"));
  const guilds = number(values.get("m_NumberOfGuildsInHighscoreList"));
  const weeks = number(values.get("m_NumberOfWeeksTermRetention"));
  if (cycle && decrees && voting && territory && points && guilds && weeks) {
    lines.push(`🏛️ **Landsraad:** ${cycle}-day cycle, ${decrees} decrees to nominate, player voting ${voting}, territory control ${territory}, ${points} control points per cycle, top ${guilds} guilds on the highscore list, terms kept for ${weeks} weeks`);
  }

  const contracts = number(values.get("m_LandsraadContractsMaxActiveAmount"));
  const bonus = number(values.get("m_LandsraadContractsDailyBonusPerDay"));
  const goal = number(values.get("m_TaskGoalAmount"), true);
  if (contracts && bonus && goal) lines.push(`📜 **Landsraad contracts:** up to ${contracts} active, daily bonus of ${bonus}, task goal of ${goal}`);

  const vehicles = number(values.get("Vehicle.MaxVehiclesPerPlayer") ?? liveSetting(live, "vehicle_max_per_player")?.value);
  if (vehicles) lines.push(`🚙 **Vehicles:** up to ${vehicles} per player`);
  return lines;
}

/** Live server settings changed from the game's default that the lines above don't already describe. */
function otherChanges(live?: LiveServerConfig | null): string[] {
  const seen = new Set<string>();
  const lines: string[] = [];
  for (const setting of [...(live?.gameplay ?? []), ...(live?.server ?? [])]) {
    if (!setting.changed || COVERED.has(setting.id) || setting.id.startsWith("coriolis_") || seen.has(setting.id)) continue;
    seen.add(setting.id);
    lines.push(`• ${setting.label.replace(/[`*_~|<>@\\]/g, "").trim() || setting.id}: **${displayValue(setting)}**`);
  }
  return lines;
}

/**
 * The glance block. `otherLimit` caps the "Also changed" list so the panel's first message stays inside Discord's
 * limit; the rest are counted in one line pointing at the dashboard's Server config page.
 */
function buildGlance(config: PlayerConfig, live?: LiveServerConfig | null, otherLimit = MAX_OTHER): string {
  const parts = [GLANCE_HEADING, "", ...glanceLines(config, live)];
  const others = otherChanges(live);
  if (others.length > 0 && otherLimit > 0) {
    parts.push("", OTHER_HEADING, ...others.slice(0, otherLimit));
    if (others.length > otherLimit) parts.push(`-# …and ${others.length - otherLimit} more on the dashboard's Server config page.`);
  } else if (others.length > 0) {
    parts.push("", `-# ${others.length} more server settings are changed; see the dashboard's Server config page.`);
  }
  return parts.join("\n");
}

export { GLANCE_HEADING, MAX_OTHER, OTHER_HEADING, PVP, PVP_FALLBACK, buildGlance, displayValue, glanceLines, liveSetting, otherChanges };
