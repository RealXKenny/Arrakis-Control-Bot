import { randomUUID } from "node:crypto";
import type { ModalSubmitInteraction } from "discord.js";

import { downloadDiscordAttachment } from "../../../infrastructure/http/discord/discordAttachment.js";
import {
  BaseImportRefusedError,
  BaseImportUnavailableError,
  MAX_BASE_FILE_BYTES,
  type BaseImportResult,
  type DashboardBaseBackupsClient,
} from "../../../infrastructure/http/dashboard/DashboardBaseBackupsClient.js";
import type { BankMember } from "../../../infrastructure/http/dashboard/DashboardBankClient.js";
import { createActorContext } from "../../../shared/actors/createActorContext.js";
import { truncateDiscordText } from "../../../shared/discord/discordLimits.js";
import { requestReference } from "../../system/requestReference.js";

export const BASE_IMPORT_BUTTON_ID = "base-import";
export const BASE_IMPORT_MODAL_ID = "base-import-modal";
export const BASE_IMPORT_FILE_ID = "base-import-file";

const TOO_LARGE = "The file is larger than 64 MiB.";

/** The member's file could not be used; the message is safe to show them. */
export class BaseFileError extends Error {}

interface UploadedFile {
  name?: string | null;
  url?: string | null;
  size?: number | null;
}

/**
 * Reads the uploaded base download or base backup as one JSON object. The dashboard decides whether it is a base it
 * can rebuild; this only keeps out what can never be one (another file type, binary data, more than 64 MiB).
 */
export async function readBaseFile(file: UploadedFile | null | undefined, fetcher?: typeof fetch): Promise<Record<string, unknown>> {
  if (!file?.name || !file.url) throw new BaseFileError("Unable to read the uploaded file.");
  if (!file.name.toLowerCase().endsWith(".json")) throw new BaseFileError("Upload the base as a .json file.");
  if ((file.size ?? 0) > MAX_BASE_FILE_BYTES) throw new BaseFileError(TOO_LARGE);
  let bytes: Buffer;
  try {
    bytes = await downloadDiscordAttachment(file.url, MAX_BASE_FILE_BYTES, TOO_LARGE, fetcher);
  } catch (error: unknown) {
    throw new BaseFileError(error instanceof Error && error.message === TOO_LARGE ? TOO_LARGE : "Unable to download the uploaded file. Try again.");
  }
  if (bytes.length === 0 || bytes.includes(0)) throw new BaseFileError("The file could not be read as JSON.");
  let parsed: unknown;
  try {
    parsed = JSON.parse(bytes.toString("utf8"));
  } catch {
    throw new BaseFileError("The file could not be read as JSON.");
  }
  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) throw new BaseFileError("This file is not a base download or base backup.");
  return parsed as Record<string, unknown>;
}

const WARNINGS: Record<string, string> = {
  "totem-yaw": "The totem faces the same way as the first building piece; a base download does not record its facing.",
  landclaim: "The land claim is centred on the totem; a base download does not record the original centre.",
};

/** The private answer after the dashboard handled the import. */
export function baseImportReply(result: BaseImportResult): string {
  const { record, stats } = result;
  const lines: string[] = [];
  if (record.status === "imported") {
    lines.push(`**${record.name}** is in your base backups.`, record.message);
    lines.push(`-# ${stats.pieces} building pieces and ${stats.placeables} placeables. Storage is placed empty.`);
    for (const code of result.warnings) if (WARNINGS[code]) lines.push(`-# ${WARNINGS[code]}`);
  } else if (record.status === "failed") {
    lines.push(`**${record.name}** was not imported.`, record.message);
  } else {
    lines.push(record.message || "The server did not confirm the import. Open your base backup tool in game before you try again, so the base is not added twice.");
  }
  return truncateDiscordText(lines.join("\n"), 1_900, "…");
}

/** The private answer when the dashboard refused the upload or could not be reached. */
export function baseImportErrorReply(error: unknown): string {
  if (error instanceof BaseFileError) return error.message;
  if (error instanceof BaseImportRefusedError) {
    if (error.code === "NOT_LINKED") return "Link your game character with the player link panel first, then try again.";
    const missing = error.missing.length > 0 ? `\n-# Pieces the converter does not know: ${error.missing.join(", ")}` : "";
    return truncateDiscordText(`${error.reason}${missing}`, 1_900, "…");
  }
  const reference = requestReference(error);
  if (error instanceof BaseImportUnavailableError && error.reason === "unsupported") return `Base imports need a newer dashboard. Ask an administrator to update it.${reference}`;
  if (error instanceof Error && (error.name === "TimeoutError" || error.name === "AbortError")) {
    return `The dashboard did not answer in time. Open your base backup tool in game before you try again, so the base is not added twice.${reference}`;
  }
  return `Base imports are not available right now. Try again in a few minutes.${reference}`;
}

/** The member who used the panel, as the dashboard knows them. */
export function baseImportMember(interaction: ModalSubmitInteraction): BankMember | null {
  const actor = createActorContext(interaction, "base-import");
  const guildId = actor.guildId ?? interaction.client.allowedGuildIds?.[0];
  return guildId ? { userId: actor.userId, guildId, username: actor.username, roleIds: actor.roleIds } : null;
}

/** Reads the upload and asks the dashboard to import it; every outcome is a private, member-facing line. */
export async function runBaseImport(client: DashboardBaseBackupsClient, member: BankMember, file: UploadedFile | null | undefined): Promise<{ text: string; result?: BaseImportResult; error?: unknown }> {
  try {
    const parsed = await readBaseFile(file);
    // Dev note: one fresh id per upload; the dashboard answers a repeat of it instead of dropping a second sietch.
    const result = await client.importBase(member, randomUUID(), parsed);
    return { text: baseImportReply(result), result };
  } catch (error: unknown) {
    return { text: baseImportErrorReply(error), error };
  }
}
