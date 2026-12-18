import { GROUPED_ACTIONS } from "../../support/commands/groupedCommandCatalog.js";
import { PLAYER_ADMIN_COMMAND_NAMES } from "../../support/commands/playerAdminCommandFactory.js";

type HelpAccess = "Everyone" | "Staff" | "Owner";

interface HelpCommandEntry {
  name: string;
  access?: HelpAccess;
  description?: string;
}

interface HelpCategory {
  id: string;
  label: string;
  description: string;
  emoji: string;
  access: HelpAccess;
  commands: HelpCommandEntry[];
}

function playerCommands(group: string): HelpCommandEntry[] {
  return Object.entries(PLAYER_ADMIN_COMMAND_NAMES)
    .filter(([key]) => key.startsWith(`${group}.`))
    .map(([, name]) => ({ name }));
}

const LEGACY_CATEGORIES: readonly HelpCategory[] = [
  { id: "general", label: "General", description: "Bot information and member utilities.", emoji: "📖", access: "Everyone", commands: [{ name: "help" }, { name: "info" }, { name: "ping" }, { name: "userinfo" }, { name: "changelog", description: "Show the release notes of the bot or the dashboard, newest first." }, { name: "roadmap", description: "See what's being built, tested and planned for the bot and the dashboard." }, { name: "dune" }, { name: "factions", description: "See how many players are Atreides, Harkonnen or neutral." }, { name: "base", description: "See your bases' water, generator fuel and how long they last." }, { name: "whereami", description: "See where your character is on the map, with the nearest named place." }, { name: "language", description: "Choose the language Arrakis Control answers you in, here and on the dashboard." }, { name: "notify", description: "Choose which DMs the bot sends you: upkeep, market, reminders, events and more." }] },
  { id: "community", label: "Community & World", description: "Players, profiles, levels, the market, the Solari leaderboard, and world events.", emoji: "🌍", access: "Everyone", commands: [{ name: "players" }, { name: "profile" }, { name: "level rank" }, { name: "level leaderboard" }, { name: "achievements" }, { name: "level event schedule", access: "Staff" }, { name: "level event status", access: "Staff" }, { name: "level event stop", access: "Staff" }, { name: "level roles status", access: "Staff" }, { name: "market" }, { name: "market-history", description: "See how an item's lowest market price moved over the last five days." }, { name: "market-watch add", description: "Get a DM when a market item's price reaches yours; shared with your dashboard market planner." }, { name: "market-watch list" }, { name: "market-watch remove" }, { name: "bank balance" }, { name: "bank withdraw solaris" }, { name: "bank withdraw item" }, { name: "trade offer" }, { name: "trade answer" }, { name: "trade list" }, { name: "daily" }, { name: "season" }, { name: "guild" }, { name: "friends add", description: "Follow a player and get a DM when they log into the game." }, { name: "friends remove" }, { name: "friends list" }, { name: "friends alerts" }, { name: "friends hide" }, { name: "friends show" }, { name: "crowd-alerts quiet", description: "Get a DM when the game server becomes quiet enough to join." }, { name: "crowd-alerts busy", description: "Get a DM when the game server gets busy, for example for an event." }, { name: "crowd-alerts show" }, { name: "crowd-alerts off" }, { name: "bounty board" }, { name: "bounty post" }, { name: "bounty cancel" }, { name: "bounty collect" }, { name: "leaderboard" }, { name: "lfg", description: "Find a group for a dungeon, PvP or a Deep Desert trip: members press Join and the post closes when full." }, { name: "giveaway start", access: "Staff" }, { name: "giveaway end", access: "Staff" }, { name: "giveaway reroll", access: "Staff" }, { name: "giveaway list", access: "Staff" }, { name: "poll create", access: "Staff" }, { name: "poll end", access: "Staff" }, { name: "poll results", access: "Staff" }, { name: "poll list", access: "Staff" }, { name: "roles add", access: "Staff", description: "Put a role on the role panel, or change its group, emoji or description." }, { name: "roles remove", access: "Staff" }, { name: "roles list", access: "Staff" }, { name: "roles refresh", access: "Staff" }, { name: "roles guilds", access: "Staff", description: "Give linked members a role for their in-game guild, or turn that off." }, { name: "roles factions", access: "Staff", description: "Give linked members an Atreides or Harkonnen role from their reputation, or turn that off." }, { name: "sticky set", access: "Staff" }, { name: "sticky setup", access: "Staff" }, { name: "sticky remove", access: "Staff" }, { name: "sticky list", access: "Staff" }, { name: "sticky refresh", access: "Staff" }, { name: "storm", description: "Show the next Coriolis storm, and turn storm alert pings on or off when the server has them." }, { name: "remind me", description: "Get a reminder here or by direct message, from 1 minute to 365 days from now." }, { name: "remind list" }, { name: "remind cancel" }, { name: "remind clear" }, { name: "poker", description: "Open a play-money Texas Hold'em table as a Discord Activity." }, { name: "chat ask", description: "Talk to the homemade chatbot: server questions, your level, storms, item IDs and more." }, { name: "chat mood" }, { name: "chat optout" }, { name: "chat optin" }, { name: "chat teach", access: "Staff" }, { name: "chat forget", access: "Staff" }, { name: "chat taught", access: "Staff" }, { name: "chat learned", access: "Staff" }, { name: "chat unlearn", access: "Staff" }, { name: "chat purge", access: "Staff" }, { name: "suggestions similar" }, { name: "suggestions summary" }, { name: "suggestions status", access: "Staff" }, { name: "suggestions panel", access: "Staff" }, { name: "suggestions feature start", access: "Staff" }, { name: "suggestions feature link", access: "Staff" }, { name: "suggestions feature done", access: "Staff" }, { name: "suggestions feature list", access: "Staff" }, { name: "voice" }, { name: "music" }, { name: "player catalog", description: "Search bundled item, skill, vehicle, journey, augment, XP, region and market references." }, { name: "advent", description: "See today's advent calendar door and the free in-game gifts you can claim." }] },
  { id: "moderation", label: "Moderation", description: "Discord member and message moderation.", emoji: "🛡️", access: "Staff", commands: [{ name: "ban" }, { name: "unban" }, { name: "kick" }, { name: "timeout" }, { name: "purge" }, { name: "warn" }, { name: "warnings" }, { name: "unwarn" }, { name: "automod" }, { name: "raid" }, { name: "slowmode-schedule" }, { name: "allowed-links" }, { name: "message-log" }, { name: "event-attendance" }, { name: "lfg-templates" }, { name: "chat-relay" }, { name: "game-broadcast" }] },
  { id: "player-items", label: "Player Items & Skills", description: "Grant items, XP, skills, and hydration.", emoji: "🎒", access: "Owner", commands: playerCommands("items") },
  { id: "player-actions", label: "Player Actions", description: "Game kicks, bans, teleports, login repair, and vehicles.", emoji: "🎯", access: "Owner", commands: playerCommands("actions") },
  { id: "player-progression", label: "Player Progression", description: "Currency, factions, specializations, journeys, and unlocks.", emoji: "📈", access: "Owner", commands: playerCommands("progression") },
  { id: "player-equipment", label: "Player Equipment", description: "Repair, refuel, and augment player equipment.", emoji: "🔧", access: "Owner", commands: playerCommands("equipment") },
  { id: "player-inventory", label: "Player Inventory", description: "Direct inventory item editing.", emoji: "📦", access: "Owner", commands: playerCommands("inventory") },
  { id: "player-resets", label: "Player Resets & Bulk", description: "Character cleanup, progression reset, and bulk actions.", emoji: "⚠️", access: "Owner", commands: [...playerCommands("reset"), ...playerCommands("bulk")] },
  { id: "backups", label: "Backups", description: "Inspect, create, restore, import, and configure backups.", emoji: "💾", access: "Owner", commands: [{ name: "backups", access: "Everyone" }, { name: "create-backup" }, { name: "restore-backup" }, { name: "restore-system-backup" }, { name: "download-backup" }, { name: "delete-backup" }, { name: "delete-all-backups" }, { name: "import-backup" }, { name: "configure-auto-backup" }] },
  { id: "server-operations", label: "Server Operations", description: "Lifecycle, services, networking, and storage maintenance.", emoji: "🖥️", access: "Owner", commands: [{ name: "start-server" }, { name: "stop-server" }, { name: "restart-server" }, { name: "services" }, { name: "restart-service" }, { name: "fix-network" }, { name: "cleanup-images" }, { name: "cleanup-build-cache" }] },
  { id: "server-monitoring", label: "Server Monitoring", description: "Live Dune and VPS status information.", emoji: "📡", access: "Everyone", commands: [{ name: "status" }, { name: "servers" }, { name: "server-usage" }] },
  { id: "updates", label: "Updates", description: "Game, stack, SteamCMD, and runtime update controls.", emoji: "🔄", access: "Owner", commands: [{ name: "check-game-update" }, { name: "apply-game-update" }, { name: "auto-update-status" }, { name: "configure-auto-update" }, { name: "check-stack-update" }, { name: "apply-stack-update" }, { name: "fix-steamcmd" }, { name: "repair-runtime" }] },
  { id: "administration", label: "Bot Administration", description: "Owner-only bot process administration.", emoji: "⚙️", access: "Owner", commands: [{ name: "reload" }] },
];

const HELP_CATEGORIES: readonly HelpCategory[] = LEGACY_CATEGORIES.map((category) => ({
  ...category,
  commands: category.commands.map((entry) => {
    const action = GROUPED_ACTIONS.find((action) => action.legacy === entry.name);
    return action ? { ...entry, name: [action.group, action.subgroup, action.name].filter(Boolean).join(" "), access: action.access, description: action.data.toJSON().description } : entry;
  }),
}));

function getHelpCategory(id: string): HelpCategory | null {
  return HELP_CATEGORIES.find((category) => category.id === id) ?? null;
}

export { HELP_CATEGORIES, getHelpCategory };
export type { HelpAccess };
