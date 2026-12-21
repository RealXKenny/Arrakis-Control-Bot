import { container } from "@sapphire/framework";
import { filterNullish } from "@sapphire/utilities";
import { ChatInputCommandInteraction, ContainerBuilder, MediaGalleryBuilder, MediaGalleryItemBuilder, SeparatorSpacingSize, SlashCommandBuilder } from "discord.js";

import { scopedLogger } from "../../../client/logger.js";
import { createV2Response } from "../../../shared/discord/componentFactory.js";
import { createPanelBanner } from "../../../shared/discord/imageFactory.js";
import { truncateDiscordText } from "../../../shared/discord/discordLimits.js";
import { createActorContext } from "../../../shared/actors/createActorContext.js";
import { PANEL_COLORS } from "../../../shared/discord/panelStyle.js";

const IMAGE_NAME = "dune-profile.png";
const UNAVAILABLE = "Unavailable";
const ACCENT_COLOR = PANEL_COLORS.accent;

const SHOW_SMUGGLER_FACTION = false;

interface PlayerData {
  linked?: boolean;
  message?: string;
  pawnId?: string | number | null;
  controllerId?: string | number | null;
  characterName?: string | null;
  onlineStatus?: string | null;
}

interface GuildRow {
  guild_id?: string | number;
  guildId?: string | number;
  id?: string | number;
  guild_name?: string;
  guildName?: string;
  name?: string;
  character_name?: string;
  characterName?: string;
}

interface GuildMemberRow {
  player_id?: string | number;
  playerId?: string | number;
  character_name?: string;
  characterName?: string;
  name?: string;
}

interface GuildMembershipResult {
  guildRow: GuildRow;
  membersResponse: unknown;
}

interface ProgressionData {
  level?: number | string;
  xp?: number | string;
  unspentSkillPoints?: number | string;
}

interface CurrencyRow {
  label?: string;
  balance?: number | string;
}

interface CurrencyData {
  rows?: CurrencyRow[];
}

interface SolarisCoinData {
  total?: number | string;
}

interface IntelData {
  intel?: number | string;
  maxIntel?: number | string;
}

interface VitalsData {
  currentHealth?: number | string;
  maxHealth?: number | string;
  hydration?: number | string;
  maxHydration?: number | string;
  spiceAddictionLevel?: number | string;
  maxSpiceAddictionLevel?: number | string;
  heatExhaustion?: number | string | null;
  maxHeatExhaustion?: number | string | null;
  sunstroke?: boolean | null;
  coldLevel?: number | string | null;
  maxColdLevel?: number | string | null;
  frostbiteStageName?: string | null;
  frostbiteStacks?: number | string | null;
}

interface ProcessedIceData {
  capabilities?: { processedIce?: boolean };
  total?: number | string;
}

interface DungeonsData {
  capabilities?: { dungeons?: boolean };
  totalRuns?: number;
}

interface CombatRow {
  controllerId?: string | number;
  kills?: number;
  deaths?: number;
  kd?: number | null;
}

interface CombatData {
  supported?: boolean;
  leaderboard?: CombatRow[];
}

interface PlayerListData {
  rows?: Array<{ actor_id?: string | number; player_pawn_id?: string | number; total_playtime_seconds?: number | string }>;
}

interface FactionRow {
  faction_name?: string;
  reputation_amount?: number | string;
  estimated_rank?: number | string;
}

interface FactionsData {
  rows?: FactionRow[];
}

interface SpecTrackRow {
  track_type?: string;
  level?: number | string;
  keystone_count?: number | string;
  keystone_total?: number | string;
  keystones?: Array<{ name?: string; owned?: boolean }>;
}

interface SpecsData {
  unspentPoints?: number | string;
  skillModules?: unknown[];
  rows?: SpecTrackRow[];
}

interface ResearchData {
  rows?: Array<{ unlocked?: boolean; researchPurchased?: boolean }>;
}

interface CustomizationsData {
  libraryAvailable?: boolean;
  rows?: Array<{ status?: string }>;
}

interface VehiclesData {
  rows?: Array<{ lifecycle_state?: string; relationship?: string }>;
}

interface ProfileData {
  progression?: ProgressionData | null;
  currency?: CurrencyData | null;
  "solaris-coin"?: SolarisCoinData | null;
  intel?: IntelData | null;
  vitals?: VitalsData | null;
  factions?: FactionsData | null;
  specs?: SpecsData | null;
  "processed-ice"?: ProcessedIceData | null;
  dungeons?: DungeonsData | null;
  combat?: CombatData | null;
  players?: PlayerListData | null;
  "research-items"?: ResearchData | null;
  customizations?: CustomizationsData | null;
  vehicles?: VehiclesData | null;
}

const getPlayerId = (player: PlayerData): string | number | null => {
  return player.pawnId ?? player.controllerId ?? null;
};

const getRows = <T>(response: unknown, keys: string[]): T[] => {
  if (!response || typeof response !== "object") {
    return [];
  }

  const data = response as Record<string, unknown>;

  for (const key of keys) {
    if (Array.isArray(data[key])) {
      return data[key] as T[];
    }
  }

  return [];
};

const getGuildRows = (response: unknown): GuildRow[] => getRows<GuildRow>(response, ["rows", "guilds", "data", "results"]);

const getGuildMemberRows = (response: unknown): GuildMemberRow[] => getRows<GuildMemberRow>(response, ["rows", "members", "data", "results"]);

const normalize = (value: unknown): string =>
  String(value ?? "")
    .trim()
    .toLowerCase();

const getGuildName = (guild: GuildRow | null): string => guild?.guild_name ?? guild?.guildName ?? guild?.name ?? "No guild";

const formatNumber = (value: unknown): string => {
  const number = Number(value);

  return Number.isFinite(number) ? Math.round(number).toLocaleString() : UNAVAILABLE;
};

function findGuild(response: unknown, player: PlayerData, guildMembers: GuildMembershipResult[]): GuildRow | null {
  const rows = getGuildRows(response);

  const characterName = normalize(player.characterName);
  const controllerId = normalize(player.controllerId);

  const membership = guildMembers.find(({ membersResponse }) => {
    return getGuildMemberRows(membersResponse).some((member) => {
      const memberPlayerId = normalize(member.player_id ?? member.playerId);

      const memberCharacterName = normalize(member.character_name ?? member.characterName ?? member.name);

      return (controllerId && memberPlayerId === controllerId) || (characterName && memberCharacterName === characterName);
    });
  });

  return membership?.guildRow ?? rows.find((guild) => normalize(guild.character_name ?? guild.characterName) === characterName) ?? null;
}

async function loadGuildMemberships(guildRows: GuildRow[]): Promise<GuildMembershipResult[]> {
  const results = await Promise.all(
    guildRows.map(async (guildRow) => {
      const guildId = guildRow.guild_id ?? guildRow.guildId ?? guildRow.id;

      if (!guildId) {
        scopedLogger(container.logger, "PLAYERS").warn("Guild row did not contain a valid guild ID:", JSON.stringify(guildRow));
        return null;
      }

      try {
        const membersResponse = await container.client.duneApi.call("GET", "/api/guilds/{guildId}/members", {
          routeParams: {
            guildId,
          },
        });

        scopedLogger(container.logger, "PLAYERS").debug(`Profile guild members response (${guildId}):`, JSON.stringify(membersResponse, null, 2));

        return {
          guildRow,
          membersResponse,
        };
      } catch (error: unknown) {
        const message = error instanceof Error ? error.message : String(error);

        scopedLogger(container.logger, "PLAYERS").warn(`Unable to load members for guild ${guildId}: ${message}`);

        return null;
      }
    }),
  );

  return results.filter(filterNullish);
}

const CONTROLLER_ID = /^[1-9]\d{0,18}$/;

/** Reads that are not `/api/players/{id}/<view>`: recorded PvP combat for this character and the directory row with its playtime. */
async function loadExtraData(player: PlayerData): Promise<Pick<ProfileData, "combat" | "players">> {
  const controllerId = String(player.controllerId ?? "");
  const name = (player.characterName ?? "").trim().slice(0, 64);
  const quiet = async (work: () => Promise<unknown>, label: string): Promise<unknown> => {
    try {
      return await work();
    } catch (error: unknown) {
      scopedLogger(container.logger, "PLAYERS").debug(`Profile ${label} unavailable: ${error instanceof Error ? error.message : String(error)}`);
      return null;
    }
  };
  const [combat, players] = await Promise.all([
    CONTROLLER_ID.test(controllerId) ? quiet(() => container.client.duneApi.call("GET", "/api/players/combat", { query: { controllerId, leaderboardLimit: 10, killsLimit: 10 } }), "combat") : null,
    name ? quiet(() => container.client.duneApi.call("GET", "/api/players", { query: { q: name, page: 0, pageSize: 20 } }), "players") : null,
  ]);
  return { combat: combat as CombatData | null, players: players as PlayerListData | null };
}

async function loadProfileData(playerId: string | number): Promise<ProfileData> {
  const endpoints = ["currency", "solaris-coin", "processed-ice", "factions", "intel", "specs", "progression", "vitals", "dungeons", "research-items", "customizations", "vehicles"] as const;

  const responses = await Promise.all(
    endpoints.map(async (endpoint) => {
      try {
        const response = await container.client.duneApi.call("GET", `/api/players/{playerId}/${endpoint}`, {
          routeParams: {
            playerId,
          },
        });

        // The research list and the cosmetic catalog are hundreds of rows each; their counts are what the card shows.
        if (endpoint !== "research-items" && endpoint !== "customizations") scopedLogger(container.logger, "PLAYERS").debug(`Profile response ${endpoint}:`, JSON.stringify(response, null, 2));

        return [endpoint, response] as const;
      } catch (error: unknown) {
        const message = error instanceof Error ? error.message : String(error);

        scopedLogger(container.logger, "PLAYERS").warn(`Profile endpoint ${endpoint} unavailable: ${message}`);

        return [endpoint, null] as const;
      }
    }),
  );

  return Object.fromEntries(responses);
}

const formatCurrency = (currency: CurrencyData | null | undefined, coin: SolarisCoinData | null | undefined, ice?: ProcessedIceData | null): string => {
  const currencies = currency?.rows?.map((row) => `${row.label ?? "Currency"}: **${formatNumber(row.balance)}**`).join(" · ") || UNAVAILABLE;
  const processedIce = ice && ice.capabilities?.processedIce !== false ? `\nProcessed Ice: **${formatNumber(ice.total)}**` : "";

  return `${currencies} · Solaris Coin: **${formatNumber(coin?.total)}**${processedIce}`;
};

const formatProgression = (value: ProgressionData | null | undefined): string => {
  if (!value) {
    return UNAVAILABLE;
  }

  return [`Level **${formatNumber(value.level)}**`, `XP **${formatNumber(value.xp)}**`, `Unspent skill points **${formatNumber(value.unspentSkillPoints)}**`].join(" · ");
};

const formatIntel = (value: IntelData | null | undefined): string => {
  if (!value) {
    return UNAVAILABLE;
  }

  return `**${formatNumber(value.intel)}** / ${formatNumber(value.maxIntel)}`;
};

const formatVitals = (value: VitalsData | null | undefined): string => {
  if (!value) {
    return UNAVAILABLE;
  }

  return [
    `Health **${formatNumber(value.currentHealth)} / ${formatNumber(value.maxHealth)}**`,
    `Hydration **${formatNumber(value.hydration)} / ${formatNumber(value.maxHydration)}**`,
    `Spice addiction **${formatNumber(value.spiceAddictionLevel)} / ${formatNumber(value.maxSpiceAddictionLevel)}**`,
    ...(value.heatExhaustion == null ? [] : [`Heat exhaustion **${formatNumber(value.heatExhaustion)} / ${formatNumber(value.maxHeatExhaustion)}**`]),
    ...(value.sunstroke === true ? ["**Sunstroke**"] : []),
    ...(value.coldLevel == null ? [] : [`Cold **${formatNumber(value.coldLevel)} / ${formatNumber(value.maxColdLevel)}**`]),
    ...(value.frostbiteStageName && value.frostbiteStageName !== "None" ? [`**${value.frostbiteStageName}**`] : []),
    ...(value.frostbiteStacks == null || value.frostbiteStacks === "" || !Number.isFinite(Number(value.frostbiteStacks)) ? [] : [`Frostbite stacks **${formatNumber(value.frostbiteStacks)}**`]),
  ].join(" · ");
};

const formatPlaytime = (seconds: number): string => {
  const minutes = Math.floor(seconds / 60);
  const hours = Math.floor(minutes / 60);
  const days = Math.floor(hours / 24);
  if (days > 0) return `${days} d ${hours % 24} h`;
  if (hours > 0) return `${hours} h ${minutes % 60} min`;
  return `${minutes} min`;
};

/** PvP record from the Console's recorded combat history, dungeon runs and total playtime. Parts the Console did not report are left out. */
const formatActivity = (player: PlayerData, data: ProfileData): string => {
  const parts: string[] = [];
  const controllerId = String(player.controllerId ?? "");
  if (data.combat && data.combat.supported !== false && Array.isArray(data.combat.leaderboard)) {
    const mine = data.combat.leaderboard.find((row) => String(row.controllerId) === controllerId);
    const kd = mine?.kd == null ? "—" : Number(mine.kd).toFixed(2);
    parts.push(`PvP kills **${formatNumber(mine?.kills ?? 0)}**`, `PvP deaths **${formatNumber(mine?.deaths ?? 0)}**`, `K/D ratio **${kd}**`);
  }
  if (data.dungeons?.capabilities?.dungeons === true && Number.isSafeInteger(data.dungeons.totalRuns)) parts.push(`Dungeon runs **${formatNumber(data.dungeons.totalRuns)}**`);
  const pawnId = String(player.pawnId ?? "");
  const row = data.players?.rows?.find((entry) => String(entry.actor_id ?? entry.player_pawn_id) === pawnId);
  const seconds = Number(row?.total_playtime_seconds);
  if (row && Number.isFinite(seconds) && seconds >= 0) parts.push(`Time played **${formatPlaytime(seconds)}**`);
  return parts.join(" · ") || UNAVAILABLE;
};

const formatFactions = (value: FactionsData | null | undefined): string => {
  if (!value?.rows) {
    return UNAVAILABLE;
  }

  const factions = value.rows
    .filter((row) => SHOW_SMUGGLER_FACTION || normalize(row.faction_name) !== "smuggler")
    .map((row) => `${row.faction_name ?? "Faction"}: **${formatNumber(row.reputation_amount)}** (rank ${formatNumber(row.estimated_rank)})`)
    .join("\n");

  return factions || UNAVAILABLE;
};

const formatSpecs = (value: SpecsData | null | undefined): string => {
  if (!value) {
    return UNAVAILABLE;
  }

  const summary = [`Unspent points: **${formatNumber(value.unspentPoints)}**`, `Skill modules: **${value.skillModules?.length ?? 0}**`].join(" · ");
  const tracks = (value.rows ?? [])
    .filter((row) => row.track_type)
    .map((row) => {
      const listed = Array.isArray(row.keystones) ? row.keystones : null;
      const owned = listed ? listed.filter((keystone) => keystone.owned === true).length : Number(row.keystone_count) || 0;
      const total = listed?.length || Number(row.keystone_total) || 0;
      return `${row.track_type}: level **${formatNumber(row.level ?? 0)}**, keystones **${owned}/${total}**`;
    });
  return [summary, ...tracks].join("\n");
};

const isStored = (state: unknown): boolean => state === "VehicleBackup" || state === "VehicleRecovery";

/** Research progress, unlocked cosmetics and the character's own vehicles in Vehicle Backup or Stored for Recovery. */
const formatCollection = (data: ProfileData): string => {
  const parts: string[] = [];
  const research = data["research-items"]?.rows;
  if (Array.isArray(research)) parts.push(`Research **${formatNumber(research.filter((row) => row.unlocked === true || row.researchPurchased === true).length)} / ${formatNumber(research.length)}**`);
  const cosmetics = data.customizations;
  if (cosmetics && Array.isArray(cosmetics.rows) && cosmetics.libraryAvailable !== false) parts.push(`Customizations unlocked **${formatNumber(cosmetics.rows.filter((row) => row.status === "Unlocked").length)} / ${formatNumber(cosmetics.rows.length)}**`);
  const vehicles = data.vehicles?.rows;
  if (Array.isArray(vehicles)) parts.push(`Stored vehicles **${formatNumber(vehicles.filter((row) => isStored(row.lifecycle_state) && String(row.relationship ?? "").toLowerCase() === "owner").length)}**`);
  return parts.join(" · ") || UNAVAILABLE;
};

const formatProfile = (player: PlayerData, data: ProfileData, guild: GuildRow | null): string => {
  return [
    `### ${player.characterName ?? "Unknown"}`,
    `**Status:** ${player.onlineStatus ?? "Unknown"}`,
    `**Guild:** ${getGuildName(guild)}`,
    "",
    `### Progression\n${formatProgression(data.progression)}`,
    `### Currency\n${formatCurrency(data.currency, data["solaris-coin"], data["processed-ice"])}`,
    `### Intel\n${formatIntel(data.intel)}`,
    `### Vitals\n${formatVitals(data.vitals)}`,
    `### Combat & activity\n${formatActivity(player, data)}`,
    `### Factions\n${formatFactions(data.factions)}`,
    `### Specializations\n${formatSpecs(data.specs)}`,
    `### Collection\n${formatCollection(data)}`,
  ].join("\n");
};

const command = {
  data: new SlashCommandBuilder().setName("profile").setDescription("Show your linked Dune player profile."),

  async execute(interaction: ChatInputCommandInteraction): Promise<void> {
    await interaction.deferReply();

    const { client } = container;

    if (!client.discordAdapter) {
      await interaction.editReply({
        content: "The Discord Adapter integration is not configured.",
      });
      return;
    }

    const player = (await client.discordAdapter.getCurrentPlayer(createActorContext(interaction, "/profile"))) as PlayerData | null;

    if (player?.linked !== true) {
      await interaction.editReply({
        content: truncateDiscordText(player?.message ?? "You do not have a linked Dune character yet.", 1_900, "…"),
      });
      return;
    }

    const playerId = getPlayerId(player);

    if (!playerId) {
      await interaction.editReply({
        content: "Your linked Dune character does not have a valid player ID.",
      });
      return;
    }

    scopedLogger(container.logger, "PLAYERS").debug(`Profile player ID: ${playerId}`);

    try {
      const guildResponse = await client.duneApi.call("GET", "/api/guilds", {
        query: {
          page: 0,
          pageSize: 100,
        },
      });

      scopedLogger(container.logger, "PLAYERS").debug("Profile guild response:", JSON.stringify(guildResponse, null, 2));

      const guildRows = getGuildRows(guildResponse);
      const guildMembers = await loadGuildMemberships(guildRows);

      const guild = findGuild(guildResponse, player, guildMembers);

      const [profileData, extraData] = await Promise.all([loadProfileData(playerId), loadExtraData(player)]);
      const data: ProfileData = { ...profileData, ...extraData };

      const card = new ContainerBuilder()
        .setAccentColor(ACCENT_COLOR)
        .addMediaGalleryComponents(new MediaGalleryBuilder().addItems(new MediaGalleryItemBuilder().setURL(`attachment://${IMAGE_NAME}`).setDescription("Dune character profile")))
        .addTextDisplayComponents((text) => text.setContent("## Your Dune Player"))
        .addSeparatorComponents((separator) => separator.setSpacing(SeparatorSpacingSize.Small))
        .addTextDisplayComponents((text) => text.setContent(truncateDiscordText(formatProfile(player, data, guild), 3_300)));

      const banner = createPanelBanner({
        artwork: "profile",
        filename: IMAGE_NAME,
        title: "Dune Profile",
        subtitle: player.characterName ?? "Unknown",
        detail: "Character data",
      });

      await interaction.editReply(createV2Response([card], [banner]));
    } catch (error: unknown) {
      const message = error instanceof Error ? error.message : String(error);

      scopedLogger(container.logger, "PLAYERS").error(`Unable to load Dune profile: ${message}`, error);

      await interaction.editReply({
        content: "Unable to retrieve your Dune profile right now. Please try again later.",
      });
    }
  },
};




export const groupedAction = command;
export { formatActivity, formatCollection, formatProfile, formatSpecs, formatVitals };
