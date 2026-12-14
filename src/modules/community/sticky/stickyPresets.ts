import { channelNameMatches, type NamedChannel } from "./stickyMessage.js";

/**
 * Ready-made sticky texts for `/sticky set preset:<key>`. Channels are written as `{#channel-name}` and become a
 * channel mention when the server has a channel with that name (emoji prefixes such as `💬・general` still match),
 * so no channel IDs live here. Staff can always write their own text instead.
 */
interface StickyPreset {
  key: string;
  label: string;
  content: string;
}

const STICKY_PRESETS: readonly StickyPreset[] = Object.freeze([
  {
    key: "general",
    label: "General chat",
    content: [
      "### Welcome to the Sietch",
      "- Be friendly and keep it civil. The rules are in {#rules}.",
      "- Game questions: ask here, or check {#faq} and {#how-to}.",
      "- Need staff? Open a ticket in {#open-a-ticket} instead of calling people out here.",
      "- Non-Dune chat goes to {#off-topic}, bot commands to {#bot-commands}.",
    ].join("\n"),
  },
  {
    key: "introductions",
    label: "Introductions",
    content: [
      "### Introduce yourself",
      "Tell us who you are on Arrakis:",
      "- Your in-game name and faction",
      "- How you like to play: PvE, Deep Desert PvP, building, trading",
      "- Your time zone or when you usually play",
      "Then link your character in {#link-account} so the bot and the dashboard know you.",
    ].join("\n"),
  },
  {
    key: "in-game-chat",
    label: "In-game chat bridge",
    content: [
      "### Game chat bridge",
      "This channel is connected to the game: messages here go to in-game chat, and in-game chat shows up here.",
      "- The server rules apply on both sides. Keep it clean.",
      "- Longer conversations belong in {#general}.",
    ].join("\n"),
  },
  {
    key: "off-topic",
    label: "Off-topic",
    content: [
      "### Off-topic",
      "Anything that isn't Dune, within the {#rules}.",
      "Memes, clips and screenshots have their own forums: {#memes}, {#clips} and {#screenshots}.",
    ].join("\n"),
  },
  {
    key: "bot-commands",
    label: "Bot commands",
    content: [
      "### Bot commands",
      "Use the bot here to keep the other channels clear.",
      "- `/help` lists every command.",
      "- `/level rank` and `/leaderboard` show levels and rankings.",
      "- `/storm` shows the next Coriolis storm, `/market` the CHOAM market.",
      "- `/bank balance` shows your player bank, `/remind me` sets a reminder.",
    ].join("\n"),
  },
  {
    key: "deep-desert",
    label: "Deep Desert",
    content: [
      "### Deep Desert",
      "Spice runs, routes and what you found out there.",
      "- The Deep Desert is PvP. Travel in groups and expect company.",
      "- It wipes twice a week: the weekly Coriolis storm and the Tuesday 4 AM Eastern reboot.",
      "- Alerts: {#spice-alerts}, {#reboots} and {#coriolis-storm}.",
      "- Need a crew? Try {#looking-for-group}.",
    ].join("\n"),
  },
  {
    key: "pvp",
    label: "PvP",
    content: [
      "### PvP",
      "Fights, ambushes and Deep Desert stories.",
      "- PvP happens in the Deep Desert only; the Hagga Basin is PvE.",
      "- Trash talk stays friendly. Cheating or exploit reports go to {#open-a-ticket}, not here.",
      "- Rankings: {#pvp-rankings}.",
    ].join("\n"),
  },
  {
    key: "pve",
    label: "PvE",
    content: [
      "### PvE",
      "Co-op runs, dungeons, bosses and progression.",
      "- Looking for help? Post in {#looking-for-group}.",
      "- Guides and tips: {#guides} and {#game-tips}.",
      "- Dungeon times: {#dungeon-records}.",
    ].join("\n"),
  },
  {
    key: "faction-talk",
    label: "Faction talk",
    content: [
      "### Faction talk",
      "Atreides or Harkonnen? Make your case here.",
      "- Argue the faction, not the person. Rules in {#rules}.",
      "- Guild matters go to {#guild-politics}, alliances to {#alliances}.",
    ].join("\n"),
  },
  {
    key: "guild-politics",
    label: "Guild politics",
    content: [
      "### Guild politics",
      "Diplomacy, disputes and Landsraad business between guilds.",
      "- Keep it civil. Problems that need staff go to {#open-a-ticket}, not public callouts.",
      "- Alliances: {#alliances}. Territory: {#territory}.",
    ].join("\n"),
  },
  {
    key: "war-room",
    label: "War room",
    content: [
      "### War room",
      "Plan raids, defences and Deep Desert pushes.",
      "- Keep plans here, not in public channels.",
      "- Rules still apply: no exploits, no harassment. Problems go to {#open-a-ticket}.",
      "- Need more people? Post in {#looking-for-group}.",
    ].join("\n"),
  },
  {
    key: "community-events",
    label: "Community events",
    content: [
      "### Community events",
      "Talk about upcoming and past server events here.",
      "- Event plans and sign-ups: {#event-planning}. Big news: {#announcements}.",
      "- Got an idea for an event? Share it in {#suggestions}.",
    ].join("\n"),
  },
  {
    key: "alliances",
    label: "Alliances",
    content: [
      "### Alliances",
      "Announce, look for or discuss alliances between guilds.",
      "- Say which guilds, what you offer and for how long.",
      "- Recruiting players instead? Use {#guild-recruitment}.",
    ].join("\n"),
  },
]);

function findStickyPreset(key: string): StickyPreset | undefined {
  return STICKY_PRESETS.find((preset) => preset.key === key.trim().toLowerCase());
}

interface PresetMatch {
  preset: StickyPreset;
  channelId: string;
}

/**
 * Pairs each preset with the channel of the same name (an emoji prefix such as `💬・general` still matches), for
 * `/sticky setup`. A preset with no such channel, or whose name fits more than one channel, is left out.
 */
function matchPresetChannels(channels: readonly NamedChannel[]): PresetMatch[] {
  const matches: PresetMatch[] = [];
  for (const preset of STICKY_PRESETS) {
    const exact = channels.filter((channel) => channel.name.toLowerCase() === preset.key);
    const found = exact.length > 0 ? exact : channels.filter((channel) => channelNameMatches(channel.name, preset.key));
    if (found.length === 1 && found[0]) matches.push({ preset, channelId: found[0].id });
  }
  return matches;
}

export { STICKY_PRESETS, findStickyPreset, matchPresetChannels, type PresetMatch, type StickyPreset };
