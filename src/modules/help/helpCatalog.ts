import { GROUPED_ACTIONS } from "../../support/commands/groupedCommandCatalog.js";
import { PLAYER_ADMIN_COMMAND_NAMES } from "../../support/commands/playerAdminCommandFactory.js";
import { commandExample, commandReference } from "./commandReference.js";

type HelpAccess = "Everyone" | "Staff" | "Owner";

interface HelpCommandEntry {
  /** The command path without the slash (`remind me`), or the Apps command's name. */
  name: string;
  access?: HelpAccess;
  description?: string;
  /** An Apps (right-click) command rather than a slash command. */
  app?: boolean;
  /** A short example (#147), filled in from `data/commands.json` or the curated list. */
  example?: string;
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
  { id: "general", label: "General", description: "Bot information, your language and DM settings, and game references.", emoji: "📖", access: "Everyone", commands: [{ name: "help" }, { name: "info" }, { name: "ping" }, { name: "userinfo" }, { name: "changelog", description: "Show the release notes of the bot or the dashboard, newest first." }, { name: "roadmap", description: "See what's being built, tested and planned for the bot and the dashboard." }, { name: "dune" }, { name: "language", description: "Choose the language Arrakis Control answers you in, here and on the dashboard." }, { name: "notify", description: "Choose which DMs the bot sends you: upkeep, market, reminders, events and more." }, { name: "player catalog", description: "Search bundled item, skill, vehicle, journey, augment, XP, region and market references." }, { name: "advent", description: "See today's advent calendar door and the free in-game gifts you can claim." }, { name: "gifts join" }, { name: "gifts leave" }, { name: "gifts status" }, { name: "gifts draw" }, { name: "gifts reset" }, { name: "job list" }, { name: "job post" }, { name: "job take" }, { name: "job done" }, { name: "job release" }, { name: "job cancel" }, { name: "award list" }, { name: "award vote" }, { name: "mentor" }, { name: "unwrapped" }, { name: "build list" }, { name: "build show" }, { name: "loan list" }, { name: "loan offer" }, { name: "loan accept" }, { name: "loan decline" }, { name: "loan repaid" }, { name: "tournament list" }, { name: "tournament join" }, { name: "tournament leave" }, { name: "tournament bracket" }, { name: "tournament create" }, { name: "tournament start" }, { name: "tournament winner" }, { name: "clip top" }, { name: "clip submit" }, { name: "clip vote" }] },
  { id: "character", label: "Your Character", description: "Your profile, levels, achievements, season pass, daily streak, bases and guild.", emoji: "🧭", access: "Everyone", commands: [{ name: "profile" }, { name: "level rank" }, { name: "level card" }, { name: "achievements" }, { name: "daily" }, { name: "season" }, { name: "base", description: "See your bases' water, generator fuel and how long they last." }, { name: "whereami", description: "See where your character is on the map, with the nearest named place." }, { name: "guild" }, { name: "factions", description: "See how many players are Atreides, Harkonnen or neutral." }, { name: "players" }] },
  { id: "leaderboards", label: "Leaderboards", description: "Solaris, PvP, playtime, dungeon and level rankings.", emoji: "🏆", access: "Everyone", commands: [{ name: "level leaderboard" }, { name: "leaderboard solaris" }, { name: "leaderboard pvp" }, { name: "leaderboard playtime" }, { name: "leaderboard dungeons" }, { name: "leaderboard ice" }, { name: "leaderboard builders" }, { name: "leaderboard halloffame" }, { name: "leaderboard friends" }, { name: "leaderboard rival" }] },
  { id: "economy", label: "Market, Bank & Trading", description: "Market prices and watches, the player bank, trades between players and bounties.", emoji: "💰", access: "Everyone", commands: [{ name: "market" }, { name: "duel" }, { name: "market-history", description: "See how an item's lowest market price moved over the last five days." }, { name: "market-watch add", description: "Get a DM when a market item's price reaches yours; shared with your dashboard market planner." }, { name: "market-watch list" }, { name: "market-watch remove" }, { name: "bank balance" }, { name: "bank history" }, { name: "bank pay" }, { name: "bank withdraw solaris" }, { name: "bank withdraw item" }, { name: "trade offer" }, { name: "trade answer" }, { name: "trade list" }, { name: "bounty board" }, { name: "bounty mine" }, { name: "bounty post" }, { name: "bounty cancel" }, { name: "bounty collect" }] },
  { id: "social", label: "Friends, Groups & Alerts", description: "Friend alerts, server busy and quiet alerts, groups, storms and reminders.", emoji: "🔔", access: "Everyone", commands: [{ name: "friends add", description: "Follow a player and get a DM when they log into the game." }, { name: "friends remove" }, { name: "friends list" }, { name: "friends online" }, { name: "friends alerts" }, { name: "friends hide" }, { name: "friends show" }, { name: "crowd-alerts quiet", description: "Get a DM when the game server becomes quiet enough to join." }, { name: "crowd-alerts busy", description: "Get a DM when the game server gets busy, for example for an event." }, { name: "crowd-alerts show" }, { name: "crowd-alerts off" }, { name: "lfg", description: "Find a group for a dungeon, PvP or a Deep Desert trip: members press Join and the post closes when full." }, { name: "storm", description: "Show the next Coriolis storm, and turn storm alert pings on or off when the server has them." }, { name: "remind me", description: "Get a reminder here or by direct message, from 1 minute to 365 days from now." }, { name: "remind list" }, { name: "remind cancel" }, { name: "remind clear" }] },
  { id: "voice-music", label: "Voice & Music", description: "Temporary voice rooms, music requests and playlists, and poker.", emoji: "🎵", access: "Everyone", commands: [{ name: "voice rename" }, { name: "voice limit" }, { name: "voice lock" }, { name: "voice unlock" }, { name: "voice hide" }, { name: "voice show" }, { name: "voice permit" }, { name: "voice reject" }, { name: "voice kick" }, { name: "voice delete" }, { name: "voice setup", access: "Staff" }, { name: "voice panel", access: "Staff" }, { name: "voice disable", access: "Staff" }, { name: "voice templates", access: "Staff" }, { name: "music play" }, { name: "music queue" }, { name: "music now" }, { name: "music sound" }, { name: "music skip" }, { name: "music pause" }, { name: "music resume" }, { name: "music volume" }, { name: "music stop" }, { name: "music clear" }, { name: "music panel", access: "Staff" }, { name: "music playlist save" }, { name: "music playlist play" }, { name: "music playlist list" }, { name: "music playlist delete" }, { name: "music playlist import" }, { name: "poker", description: "Open a play-money Texas Hold'em table as a Discord Activity." }] },
  { id: "chatbot", label: "Chatbot & Suggestions", description: "Talk to the chatbot and work with the suggestion forum.", emoji: "💬", access: "Everyone", commands: [{ name: "chat ask", description: "Talk to the homemade chatbot: server questions, your level, storms, item IDs and more." }, { name: "chat mood" }, { name: "chat optout" }, { name: "chat optin" }, { name: "chat teach", access: "Staff" }, { name: "chat forget", access: "Staff" }, { name: "chat taught", access: "Staff" }, { name: "chat learned", access: "Staff" }, { name: "chat unlearn", access: "Staff" }, { name: "chat purge", access: "Staff" }, { name: "chat feedback", access: "Staff" }, { name: "suggestions similar" }, { name: "suggestions summary" }, { name: "suggestions status", access: "Staff" }, { name: "suggestions panel", access: "Staff" }, { name: "suggestions feature start", access: "Staff" }, { name: "suggestions feature link", access: "Staff" }, { name: "suggestions feature done", access: "Staff" }, { name: "suggestions feature list", access: "Staff" }] },
  { id: "community-tools", label: "Community Tools", description: "Giveaways, polls, role panels, sticky notes and XP events for staff.", emoji: "🎉", access: "Staff", commands: [{ name: "giveaway start", access: "Staff" }, { name: "giveaway series", access: "Staff" }, { name: "giveaway end", access: "Staff" }, { name: "giveaway reroll", access: "Staff" }, { name: "giveaway list", access: "Staff" }, { name: "poll create", access: "Staff" }, { name: "poll end", access: "Staff" }, { name: "poll results", access: "Staff" }, { name: "poll list", access: "Staff" }, { name: "roles add", access: "Staff", description: "Put a role on the role panel, or change its group, emoji or description." }, { name: "roles remove", access: "Staff" }, { name: "roles list", access: "Staff" }, { name: "roles refresh", access: "Staff" }, { name: "roles guilds", access: "Staff", description: "Give linked members a role for their in-game guild, or turn that off." }, { name: "roles factions", access: "Staff", description: "Give linked members an Atreides or Harkonnen role from their reputation, or turn that off." }, { name: "sticky set", access: "Staff" }, { name: "sticky setup", access: "Staff" }, { name: "sticky remove", access: "Staff" }, { name: "sticky list", access: "Staff" }, { name: "sticky refresh", access: "Staff" }, { name: "level event schedule", access: "Staff" }, { name: "level event status", access: "Staff" }, { name: "level event stop", access: "Staff" }, { name: "level roles status", access: "Staff" }] },
  { id: "apps", label: "Apps (right-click)", description: "Commands found by right-clicking a member or a message and choosing Apps.", emoji: "🖱️", access: "Everyone", commands: [{ name: "Report player", app: true, description: "Report a member to staff: opens the player report form for the member you right-clicked." }, { name: "Translate", app: true, description: "Translate a message into your Discord language, privately." }] },
  { id: "moderation", label: "Moderation", description: "Discord member and message moderation.", emoji: "🛡️", access: "Staff", commands: [{ name: "ban" }, { name: "unban" }, { name: "kick" }, { name: "timeout" }, { name: "purge" }, { name: "warn" }, { name: "warnings" }, { name: "unwarn" }, { name: "case" }, { name: "cases" }, { name: "tickets queue" }, { name: "tickets priority" }, { name: "tickets similar" }, { name: "evidence" }, { name: "report" }, { name: "automod" }, { name: "raid" }, { name: "slowmode-schedule" }, { name: "allowed-links" }, { name: "message-log" }, { name: "answer send" }, { name: "answer save" }, { name: "answer remove" }, { name: "answer list" }, { name: "temprole give" }, { name: "temprole remove" }, { name: "temprole list" }, { name: "report-scam" }, { name: "lyrics" }, { name: "trivia" }, { name: "maintenance" }, { name: "spotlight" }, { name: "duty on" }, { name: "duty off" }, { name: "event-attendance" }, { name: "lfg-templates" }, { name: "chat-relay" }, { name: "game-broadcast" }] },
  { id: "player-items", label: "Player Items & Skills", description: "Grant items, XP, skills, and hydration.", emoji: "🎒", access: "Owner", commands: playerCommands("items") },
  { id: "player-actions", label: "Player Actions", description: "Game kicks, bans, teleports, login repair, and vehicles.", emoji: "🎯", access: "Owner", commands: playerCommands("actions") },
  { id: "player-progression", label: "Player Progression", description: "Currency, factions, specializations, journeys, and unlocks.", emoji: "📈", access: "Owner", commands: playerCommands("progression") },
  { id: "player-equipment", label: "Player Equipment", description: "Repair, refuel, and augment player equipment.", emoji: "🔧", access: "Owner", commands: playerCommands("equipment") },
  { id: "player-inventory", label: "Player Inventory", description: "Direct inventory item editing.", emoji: "📦", access: "Owner", commands: playerCommands("inventory") },
  { id: "player-resets", label: "Player Resets & Bulk", description: "Character cleanup, progression reset, and bulk actions.", emoji: "⚠️", access: "Owner", commands: [...playerCommands("reset"), ...playerCommands("bulk")] },
  { id: "backups", label: "Backups", description: "Inspect, create, restore, import, and configure backups.", emoji: "💾", access: "Owner", commands: [{ name: "backups", access: "Everyone" }, { name: "create-backup" }, { name: "restore-backup" }, { name: "restore-system-backup" }, { name: "download-backup" }, { name: "delete-backup" }, { name: "delete-all-backups" }, { name: "import-backup" }, { name: "configure-auto-backup" }] },
  { id: "server-operations", label: "Server Operations", description: "Lifecycle, services, networking, and storage maintenance.", emoji: "🖥️", access: "Owner", commands: [{ name: "start-server" }, { name: "stop-server" }, { name: "restart-server" }, { name: "services" }, { name: "restart-service" }, { name: "fix-network" }, { name: "cleanup-images" }, { name: "cleanup-build-cache" }] },
  { id: "server-monitoring", label: "Server Monitoring", description: "Live Dune and VPS status information.", emoji: "📡", access: "Everyone", commands: [{ name: "status" }, { name: "server-queue" }, { name: "servers" }, { name: "server-usage" }] },
  { id: "updates", label: "Updates", description: "Game, stack, SteamCMD, and runtime update controls.", emoji: "🔄", access: "Owner", commands: [{ name: "check-game-update" }, { name: "apply-game-update" }, { name: "auto-update-status" }, { name: "configure-auto-update" }, { name: "check-stack-update" }, { name: "apply-stack-update" }, { name: "fix-steamcmd" }, { name: "repair-runtime" }] },
  { id: "administration", label: "Bot Administration", description: "Owner-only bot process administration.", emoji: "⚙️", access: "Owner", commands: [{ name: "reload" }, { name: "restore-member-posts" }] },
];

/**
 * The categories as members see them (#147). Grouped commands get their real path, access and description from the
 * grouped command catalog; every other entry falls back to the registered description in `data/commands.json`, and
 * each entry gets a short example. Every runnable command appears exactly once (`tests/modules/help/helpBrowser.test.ts`
 * checks the catalog against `data/commands.json`).
 */
const HELP_CATEGORIES: readonly HelpCategory[] = LEGACY_CATEGORIES.map((category) => ({
  ...category,
  commands: category.commands.map((entry) => {
    const action = GROUPED_ACTIONS.find((action) => action.legacy === entry.name);
    const resolved = action ? { ...entry, name: [action.group, action.subgroup, action.name].filter(Boolean).join(" "), access: action.access, description: action.data.toJSON().description } : entry;
    const reference = commandReference().get(resolved.name);
    const description = resolved.description ?? (reference?.description || undefined);
    const example = commandExample(resolved.name);
    return { ...resolved, ...(description ? { description } : {}), ...(example ? { example } : {}) };
  }),
}));

function getHelpCategory(id: string): HelpCategory | null {
  return HELP_CATEGORIES.find((category) => category.id === id) ?? null;
}

/** A search hit: the entry and the category it is listed in. */
interface HelpSearchHit {
  entry: HelpCommandEntry;
  category: HelpCategory;
}

/** Longest search text accepted; longer text is cut. */
const SEARCH_MAX = 100;

/** Lower case, no leading slash or punctuation, words split on spaces and hyphens kept. */
function searchWords(text: string): string[] {
  return text.toLowerCase().replace(/^\s*\//, "").replace(/[^\p{L}\p{N}\s-]/gu, " ").split(/\s+/).filter(Boolean);
}

/**
 * Finds commands by name and description (#147). Every word must appear in the name, the description or the category
 * label. Name matches rank first: the exact name, then names that start with the text, then names containing every
 * word, then description-only matches; ties keep catalog order, so related commands stay together.
 */
function searchHelp(query: string): HelpSearchHit[] {
  const words = searchWords(query.slice(0, SEARCH_MAX));
  if (!words.length) return [];
  const phrase = words.join(" ");
  const hits: { hit: HelpSearchHit; rank: number; order: number }[] = [];
  let order = 0;
  for (const category of HELP_CATEGORIES) {
    for (const entry of category.commands) {
      order += 1;
      const name = entry.name.toLowerCase();
      const haystack = `${name} ${(entry.description ?? "").toLowerCase()} ${category.label.toLowerCase()}`;
      if (!words.every((word) => haystack.includes(word))) continue;
      const rank = name === phrase ? 0 : name.startsWith(phrase) ? 1 : words.every((word) => name.includes(word)) ? 2 : 3;
      hits.push({ hit: { entry, category }, rank, order });
    }
  }
  return hits.sort((a, b) => a.rank - b.rank || a.order - b.order).map(({ hit }) => hit);
}

export { HELP_CATEGORIES, SEARCH_MAX, getHelpCategory, searchHelp };
export type { HelpAccess, HelpCategory, HelpCommandEntry, HelpSearchHit };
