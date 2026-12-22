type RoleDefinition = [label: string, description: string, envName: string, category: string];

type RoleOption = {
  label: string;
  description: string;
  value: string;
};

/** A role offered on the role panel before it is checked against the live guild. */
interface SelfRoleEntry {
  roleId: string;
  category: string;
  emoji: string | null;
  description: string | null;
  /** Built-in `ROLE_*_ID` roles come from the environment; staff add the rest with `/roles add`. */
  source: "env" | "custom";
  /** Community level needed to pick it (#198). */
  minLevel?: number;
}

const CLEAR_ROLES_VALUE = "clear-all-self-assignable-roles";

const DEFAULT_CATEGORIES = ["Playstyle", "Factions", "Notifications"] as const;

const ROLE_DEFINITIONS: RoleDefinition[] = [
  ["⚔️ PvP", "Find warriors and join the fight.", "ROLE_PVP_ID", "Playstyle"],
  ["🏹 PvE", "Hunt bosses, explore and conquer the desert.", "ROLE_PVE_ID", "Playstyle"],
  ["🏗️ Builder", "Turn sand into strongholds.", "ROLE_BUILDER_ID", "Playstyle"],
  ["⛏️ Crafter", "Gathering, crafting and production.", "ROLE_CRAFTER_ID", "Playstyle"],
  ["💰 Trader", "Trade resources and dominate the Spice Market.", "ROLE_TRADER_ID", "Playstyle"],
  ["🧭 Explorer", "Explore Arrakis and uncover its secrets.", "ROLE_EXPLORER_ID", "Playstyle"],
  ["🔥 Endgame", "Take on the hardest content.", "ROLE_ENDGAME_ID", "Playstyle"],
  ["🦅 House Atreides", "Honor, discipline and duty.", "ROLE_ATREIDES_ID", "Factions"],
  ["🐍 House Harkonnen", "Power, ambition and domination.", "ROLE_HARKONNEN_ID", "Factions"],
  ["🌵 Fremen", "Adapt to the desert. Become part of Arrakis.", "ROLE_FREMEN_ID", "Factions"],
  ["⚖️ Neutral", "Walk your own path.", "ROLE_NEUTRAL_ID", "Factions"],
  ["📢 Announcements", "Important server updates.", "ROLE_ANNOUNCEMENTS_ID", "Notifications"],
  ["🎉 Events", "Community events and activities.", "ROLE_EVENTS_ID", "Notifications"],
  ["☠️ PvP Alerts", "PvP-related announcements.", "ROLE_PVP_ALERTS_ID", "Notifications"],
  ["🏦 Market Alerts", "Trading and marketplace updates.", "ROLE_MARKET_ALERTS_ID", "Notifications"],
  ["👥 LFG Alerts", "Looking-for-group notifications.", "ROLE_LFG_ALERTS_ID", "Notifications"],
];

function configuredRoleId(envName: string, env: NodeJS.ProcessEnv): string | null {
  const value = env[envName]?.trim();
  return !value || value.startsWith("replace_with_") ? null : value;
}

/** Leading emoji of a built-in label, such as `⚔️` from `⚔️ PvP`. */
function labelEmoji(label: string): string | null {
  const space = label.indexOf(" ");
  return space > 0 ? label.slice(0, space) : null;
}

function getConfiguredRoleOptions(env: NodeJS.ProcessEnv = process.env): RoleOption[] {
  const seen = new Set<string>();
  return ROLE_DEFINITIONS.flatMap(([label, description, envName]) => {
    const value = configuredRoleId(envName, env);
    if (!value || seen.has(value)) return [];
    seen.add(value);
    return [{ label, description, value }];
  });
}

/** The built-in `ROLE_*_ID` roles, in panel order, with their default category, emoji and description. */
function getDefaultRoleEntries(env: NodeJS.ProcessEnv = process.env): SelfRoleEntry[] {
  const seen = new Set<string>();
  return ROLE_DEFINITIONS.flatMap(([label, description, envName, category]) => {
    const roleId = configuredRoleId(envName, env);
    if (!roleId || seen.has(roleId)) return [];
    seen.add(roleId);
    return [{ roleId, category, emoji: labelEmoji(label), description, source: "env" as const }];
  });
}

function getConfiguredRoleIds(): Set<string> {
  return new Set(getConfiguredRoleOptions().map((option) => option.value));
}

function selectedRoleIds(values: readonly string[], allowedRoleIds: ReadonlySet<string>): string[] {
  if (values.includes(CLEAR_ROLES_VALUE)) return [];
  return values.filter((id) => allowedRoleIds.has(id));
}

export { CLEAR_ROLES_VALUE, DEFAULT_CATEGORIES, getConfiguredRoleIds, getConfiguredRoleOptions, getDefaultRoleEntries, selectedRoleIds, type SelfRoleEntry };
