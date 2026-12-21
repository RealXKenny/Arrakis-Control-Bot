import { InteractionHandler, InteractionHandlerTypes } from "@sapphire/framework";
import { MessageFlags, ModalSubmitInteraction } from "discord.js";

import { BLUEPRINT_LIMITS } from "../../../infrastructure/config/limits.js";
import { createActorContext } from "../../../shared/actors/createActorContext.js";
import { truncateDiscordText } from "../../../shared/discord/discordLimits.js";
import { RateLimitedInteractionHandler } from "../../../support/interactions/RateLimitedInteractionHandler.js";
import { matchesCustomId } from "../../../support/interactions/componentCustomIds.js";
import { replyLinkingNotSetUp } from "../../../support/interactions/adapterFailureReply.js";

const MINIMUM_OFFLINE_MS = BLUEPRINT_LIMITS.minimumOfflineMs;

interface LinkedPlayer {
  linked?: boolean;
  pawnId?: string | number | null;
  characterName?: string | null;
  controllerId?: string | number | null;
  onlineStatus?: string | boolean | null;
  online?: boolean | null;

  lastLogoutTime?: string | number | Date | null;
  last_logout_time?: string | number | Date | null;
  lastOfflineTime?: string | number | Date | null;
  last_offline_time?: string | number | Date | null;
}

interface PlayerProfile {
  status?: string | boolean | null;
  onlineStatus?: string | boolean | null;
  online_status?: string | boolean | null;

  player?: {
    status?: string | boolean | null;
    onlineStatus?: string | boolean | null;
    lastLogoutTime?: string | number | Date | null;
    last_logout_time?: string | number | Date | null;
  } | null;

  player_controller_id?: string | number | null;
  playerControllerId?: string | number | null;
  controller_id?: string | number | null;
  controllerId?: string | number | null;
  player_id?: string | number | null;
  playerId?: string | number | null;
  pawn_id?: string | number | null;
  pawnId?: string | number | null;

  character_name?: string | null;
  characterName?: string | null;

  lastLogoutTime?: string | number | Date | null;
  last_logout_time?: string | number | Date | null;
  lastOfflineTime?: string | number | Date | null;
  last_offline_time?: string | number | Date | null;

  last_seen?: string | number | Date | null;
  lastSeen?: string | number | Date | null;
  updatedAt?: string | number | Date | null;
  updated_at?: string | number | Date | null;
}

interface PlayerListResponse {
  rows?: PlayerProfile[];
  players?: PlayerProfile[];
  data?: PlayerProfile[];
  results?: PlayerProfile[];
  items?: PlayerProfile[];
}

async function execute(interaction: ModalSubmitInteraction): Promise<void> {
    const { discordAdapter, duneApi, auditLogger } = interaction.client;

    if (!discordAdapter) {
      await replyLinkingNotSetUp(interaction);
      return;
    }

    await interaction.deferReply({
      flags: MessageFlags.Ephemeral,
    });

    const actor = createActorContext(interaction, "blueprint-upload");
    const linked = (await discordAdapter.getCurrentPlayer(actor)) as LinkedPlayer | null;

    if (!linked?.linked) {
      await interaction.editReply("You must link a Dune character before uploading a blueprint.");
      return;
    }

    const playerId = linked.pawnId;

    if (!playerId) {
      await interaction.editReply("Your linked Dune character does not have a valid player pawn ID. " + "Please unlink and link your account again.");
      return;
    }

    const playerList = (await duneApi.call("GET", "/api/players", {
      query: {
        q: linked.characterName ?? "",
        status: "all",
        page: 0,
        pageSize: 50,
      },
    })) as PlayerListResponse | PlayerProfile[];

    const profile = findLinkedPlayer(playerList, linked);

    if (!profile) {
      await interaction.editReply("Unable to find your linked character in the Dune Console. " + "Please unlink and link your account again.");
      return;
    }

    if (isOnline(linked, profile)) {
      await interaction.editReply("Your linked character must be offline for at least one minute " + "before uploading a blueprint.");
      return;
    }

    const offlineAt = getOfflineTimestamp(linked, profile);

    if (!offlineAt) {
      await interaction.editReply("Unable to confirm when your character went offline. " + "Please wait and try again.");
      return;
    }

    const elapsed = Date.now() - offlineAt.getTime();

    if (elapsed < MINIMUM_OFFLINE_MS) {
      const remainingSeconds = Math.ceil((MINIMUM_OFFLINE_MS - elapsed) / 1000);

      await interaction.editReply(`Your character must remain offline for ${remainingSeconds} more ` + `second${remainingSeconds === 1 ? "" : "s"} before uploading a blueprint.`);
      return;
    }

    const files = interaction.fields.getUploadedFiles("blueprint-file", true);

    if (files.size !== 1) {
      await interaction.editReply("Upload exactly one blueprint JSON file at a time.");
      return;
    }

    const file = files.first();

    if (!file) {
      await interaction.editReply("Unable to read the uploaded blueprint file.");
      return;
    }

    const result = await duneApi.importBlueprint(String(playerId), file);

    await interaction.editReply(truncateDiscordText(result.message ?? `Blueprint imported for ${linked.characterName ?? "your linked character"}.`, 1_900, "…"));

  await auditLogger?.blueprintImported(interaction, linked, result, file);
}

const handler = {
  customId: "blueprint-upload-modal",
  execute,
};

class BlueprintUploadModal extends RateLimitedInteractionHandler<ModalSubmitInteraction> {
  public constructor(context: InteractionHandler.LoaderContext, options: InteractionHandler.Options) {
    super(context, { ...options, interactionHandlerType: InteractionHandlerTypes.ModalSubmit });
  }

  public override parse(interaction: ModalSubmitInteraction) {
    return matchesCustomId(interaction.customId, handler.customId) ? this.some() : this.none();
  }

  protected override handle(interaction: ModalSubmitInteraction): Promise<void> {
    return handler.execute(interaction);
  }
}

function isOnline(linked: LinkedPlayer, profile: PlayerProfile): boolean {
  if (linked.online === true || String(linked.onlineStatus).toLowerCase() === "online") {
    return true;
  }

  const status = profile.status ?? profile.onlineStatus ?? profile.online_status ?? profile.player?.status ?? profile.player?.onlineStatus;

  return status === true || String(status).toLowerCase() === "online";
}

function findLinkedPlayer(response: PlayerListResponse | PlayerProfile[] | null | undefined, linked: LinkedPlayer): PlayerProfile | null {
  const rows = getPlayerRows(response);

  if (rows.length === 0) {
    return null;
  }

  const linkedName = normalize(linked.characterName);
  const pawnId = normalize(linked.pawnId);
  const controllerId = normalize(linked.controllerId);

  if (pawnId) {
    const pawnMatch = rows.find((player) => [player.player_id, player.playerId, player.pawn_id, player.pawnId].some((value) => normalize(value) === pawnId));

    if (pawnMatch) return pawnMatch;
  }

  if (controllerId) {
    const controllerMatch = rows.find((player) =>
      [player.player_controller_id, player.playerControllerId, player.controller_id, player.controllerId].some((value) => normalize(value) === controllerId),
    );

    if (controllerMatch) return controllerMatch;
  }

  return linkedName ? rows.find((player) => normalize(player.character_name ?? player.characterName) === linkedName) ?? null : null;
}

function getPlayerRows(response: PlayerListResponse | PlayerProfile[] | null | undefined): PlayerProfile[] {
  if (Array.isArray(response)) {
    return response;
  }

  if (!response) {
    return [];
  }

  return response.rows ?? response.players ?? response.data ?? response.results ?? response.items ?? [];
}

function getOfflineTimestamp(linked: LinkedPlayer, profile: PlayerProfile): Date | null {
  const values: Array<string | number | Date | null | undefined> = [
    linked.lastLogoutTime,
    linked.last_logout_time,
    linked.lastOfflineTime,
    linked.last_offline_time,

    profile.lastLogoutTime,
    profile.last_logout_time,
    profile.lastOfflineTime,
    profile.last_offline_time,

    profile.player?.lastLogoutTime,
    profile.player?.last_logout_time,

    profile.last_seen,
    profile.lastSeen,
    profile.updatedAt,
    profile.updated_at,
  ];

  for (const value of values) {
    if (value === undefined || value === null || value === "") continue;

    const timestamp = new Date(value);

    if (!Number.isNaN(timestamp.getTime())) return timestamp;
  }

  return null;
}

function normalize(value: unknown): string {
  return String(value ?? "")
    .trim()
    .toLowerCase();
}

export { BlueprintUploadModal, execute };
