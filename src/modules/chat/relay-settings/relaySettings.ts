/**
 * Choose which game chats to relay (#114, April 2027 roadmap): pure parts.
 *
 * The chat bridge's routes (`CHAT_BRIDGE_ROUTES`, `CHAT_BRIDGE_PROXIMITY_ROUTES`) still decide which Discord channels
 * are bridge channels and for which maps. On top of that, staff choose per Discord channel what it carries:
 *
 * - `map`: map chat from the game (the map's normal chat);
 * - `proximity`: proximity (nearby) chat, when the proximity relay is on;
 * - `toGame`: messages members write in the channel go into the game's map chat.
 *
 * A channel staff never changed carries everything its routes allow, so existing setups behave exactly as before.
 * Guild chat channels (#81) are not covered: each belongs to one game guild and always relays both ways.
 */
type RelayKind = "map" | "proximity" | "toGame";

interface RelayChannelSetting {
  guildId: string;
  channelId: string;
  map: boolean;
  proximity: boolean;
  toGame: boolean;
}

/** What a bridge channel can carry given the configured routes, before any staff choice. */
interface RelayCapabilities {
  map: boolean;
  proximity: boolean;
  toGame: boolean;
}

const RELAY_KINDS: readonly RelayKind[] = Object.freeze(["map", "proximity", "toGame"]);

const KIND_LABELS: Readonly<Record<RelayKind, string>> = Object.freeze({
  map: "Map chat",
  proximity: "Proximity chat",
  toGame: "Discord to game",
});

/** The filter the relay asks before each delivery. Channels without a setting allow everything. */
interface RelayFilter {
  allows(channelId: string, kind: RelayKind): boolean;
}

/** A filter over saved settings, by channel id. */
function relayFilter(settings: readonly RelayChannelSetting[]): RelayFilter {
  const byChannel = new Map(settings.map((setting) => [setting.channelId, setting]));
  return { allows: (channelId, kind) => byChannel.get(channelId)?.[kind] ?? true };
}

/**
 * The setting to save from what staff picked and what the channel can carry. Omitted choices keep the current value
 * (or on). Refuses a channel that is not a bridge channel, turning on something the routes don't carry, and a
 * setting that turns everything off (staff should remove the route instead, so the channel isn't silently dead).
 */
function resolveRelaySetting(
  base: { guildId: string; channelId: string },
  capabilities: RelayCapabilities,
  current: RelayChannelSetting | null,
  choice: Partial<Record<RelayKind, boolean | null>>,
): { setting: RelayChannelSetting } | { error: string } {
  if (!capabilities.map && !capabilities.proximity) {
    return { error: "That channel is not a chat bridge channel. Bridge channels are set with CHAT_BRIDGE_ROUTES and CHAT_BRIDGE_PROXIMITY_ROUTES." };
  }
  const next = {} as Record<RelayKind, boolean>;
  for (const kind of RELAY_KINDS) {
    const picked = choice[kind];
    if (picked === true && !capabilities[kind]) {
      return { error: `${KIND_LABELS[kind]} can't be turned on here: this channel's routes don't carry it.` };
    }
    next[kind] = capabilities[kind] && (picked ?? current?.[kind] ?? true);
  }
  if (!next.map && !next.proximity && !next.toGame) {
    return { error: "That would turn everything off. Leave at least one on, or remove the channel from the bridge routes." };
  }
  return { setting: { ...base, ...next } };
}

/** A channel's setting as a line for staff, showing only what its routes can carry. */
function describeRelay(channelId: string, capabilities: RelayCapabilities, filter: RelayFilter): string {
  const parts = RELAY_KINDS.filter((kind) => capabilities[kind]).map((kind) => `${KIND_LABELS[kind]} ${filter.allows(channelId, kind) ? "on" : "off"}`);
  return [`<#${channelId}>`, ...parts].join(" · ");
}

export { KIND_LABELS, RELAY_KINDS, describeRelay, relayFilter, resolveRelaySetting };
export type { RelayCapabilities, RelayChannelSetting, RelayFilter, RelayKind };
