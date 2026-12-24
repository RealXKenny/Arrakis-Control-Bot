import { randomBytes } from "node:crypto";

import { container } from "@sapphire/framework";
import {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  ContainerBuilder,
  MessageFlags,
  ModalBuilder,
  SeparatorSpacingSize,
  TextInputBuilder,
  TextInputStyle,
  type ButtonInteraction,
  type ChatInputCommandInteraction,
  type ModalSubmitInteraction,
} from "discord.js";

import { scopedLogger } from "../../../client/logger.js";
import { DuneConsoleApiError } from "../../../infrastructure/http/dune-console/DuneConsoleClient.js";
import { createV2Response, type ResponseBanner } from "../../../shared/discord/componentFactory.js";
import { truncateDiscordText } from "../../../shared/discord/discordLimits.js";
import { PANEL_COLORS } from "../../../shared/discord/panelStyle.js";
import { formatBackupResponse } from "./backupActions.js";

const RESPONSE_BANNER: ResponseBanner = { artwork: "restore", title: "System restore", subtitle: "Owner restore", detail: "Dune Console system backups" };

/**
 * Restore an encrypted system backup from Discord with the Console's preview-then-apply flow
 * (`POST /api/backups/system/{name}/restore`). The Console refuses an apply (409) unless the same API key
 * previewed that archive successfully within ADMIN_RESTORE_PREVIEW_TTL_MS (default 15 minutes). Every staff
 * member shares the bot's key, so the bot adds its own binding: only the member who ran the preview can
 * apply it, only while the session is open, and only after typing the archive name.
 */

const SYSTEM_RESTORE_ROUTE = "/api/backups/system/{name}/restore";
const SYSTEM_RESTORE_PREFIX = "system-restore:";
/** One minute under the Console's default preview window, so the bot never offers an apply the Console already forgot. */
const SESSION_TTL_MS = 14 * 60_000;
/** Previews decrypt the archive; applies restore the database. Both stay under Discord's 15-minute interaction token. */
const PREVIEW_TIMEOUT_MS = 5 * 60_000;
const APPLY_TIMEOUT_MS = 12 * 60_000;
const MAX_SESSIONS = 25;
const MIN_PASSPHRASE = 12;
const MAX_PASSPHRASE = 1_024;
const MAX_ARCHIVE_NAME = 255;

/** Role keys allowed to preview and apply a system restore. Checked again on every button and modal. */
const SYSTEM_RESTORE_ROLE_KEYS: readonly string[] = ["OWNER_ROLE_ID"];

const RESTORE_CHOICES = ["adopt-backup", "keep-current"] as const;
type RestoreChoice = (typeof RESTORE_CHOICES)[number];

type SessionState = "pending" | "previewing" | "previewed" | "applying";

interface SystemRestoreSession {
  id: string;
  userId: string;
  guildId: string | null;
  name: string;
  identityMode: RestoreChoice | null;
  auditLogMode: RestoreChoice | null;
  passphrase: string | null;
  state: SessionState;
  expiresAt: number;
}

interface RestoreRequestBody {
  passphrase: string;
  apply?: true;
  identityMode?: RestoreChoice;
  auditLogMode?: RestoreChoice;
}

type RoleSource = { roles?: unknown } | null | undefined;

class SystemRestoreSessions {
  private readonly sessions = new Map<string, SystemRestoreSession>();

  constructor(private readonly now: () => number = Date.now) {}

  create(input: Pick<SystemRestoreSession, "userId" | "guildId" | "name" | "identityMode" | "auditLogMode">): SystemRestoreSession {
    this.sweep();
    // A member starting a new restore drops their older one, so a stale passphrase never lingers.
    for (const session of this.sessions.values()) if (session.userId === input.userId) this.delete(session.id);
    if (this.sessions.size >= MAX_SESSIONS) {
      const oldest = [...this.sessions.values()].sort((a, b) => a.expiresAt - b.expiresAt)[0];
      if (oldest) this.delete(oldest.id);
    }
    const session: SystemRestoreSession = { ...input, id: randomBytes(9).toString("base64url"), passphrase: null, state: "pending", expiresAt: this.now() + SESSION_TTL_MS };
    this.sessions.set(session.id, session);
    return session;
  }

  get(id: string): SystemRestoreSession | null {
    this.sweep();
    return this.sessions.get(id) ?? null;
  }

  /** The Console's preview window starts at the preview, so the bot's does too. */
  markPreviewed(session: SystemRestoreSession, passphrase: string): void {
    session.passphrase = passphrase;
    session.state = "previewed";
    session.expiresAt = this.now() + SESSION_TTL_MS;
  }

  delete(id: string): void {
    const session = this.sessions.get(id);
    if (session) session.passphrase = null;
    this.sessions.delete(id);
  }

  get size(): number {
    this.sweep();
    return this.sessions.size;
  }

  private sweep(): void {
    const now = this.now();
    for (const session of this.sessions.values()) {
      // An apply in flight keeps its session until the Console answers.
      if (session.expiresAt <= now && session.state !== "applying") this.delete(session.id);
    }
  }
}

const sessions = new SystemRestoreSessions();

function memberHasRole(member: RoleSource, roleId: string): boolean {
  const roles = member?.roles;
  if (Array.isArray(roles)) return roles.includes(roleId);
  if (roles && typeof roles === "object" && "cache" in roles) {
    const cache = (roles as { cache?: unknown }).cache;
    return cache instanceof Map && cache.has(roleId);
  }
  return false;
}

function canRestoreSystemBackups(member: RoleSource, env: Readonly<Record<string, string | undefined>> = process.env): boolean {
  return SYSTEM_RESTORE_ROLE_KEYS.some((key) => {
    const roleId = env[key]?.trim();
    return Boolean(roleId) && memberHasRole(member, roleId as string);
  });
}

/** Archive names come from the Console's list. Refuse path separators, control characters and backticks. */
function validateArchiveName(value: string): string | null {
  const name = value.trim();
  if (!name || name.length > MAX_ARCHIVE_NAME) return null;
  if (name === "." || name === ".." || /[/\\`]/.test(name)) return null;
  // eslint-disable-next-line no-control-regex
  if (/[\u0000-\u001f\u007f]/.test(name)) return null;
  return name;
}

/** The Console's rule for restore passphrases: 12-1,024 characters on one line. */
function validatePassphrase(value: string): string | null {
  if (value.length < MIN_PASSPHRASE || value.length > MAX_PASSPHRASE) return null;
  if (/[\r\n]/.test(value)) return null;
  return value;
}

function parseChoice(value: string | null): RestoreChoice | null {
  return RESTORE_CHOICES.includes(value as RestoreChoice) ? (value as RestoreChoice) : null;
}

function buildRestoreBody(session: SystemRestoreSession, passphrase: string, apply: boolean): RestoreRequestBody {
  return {
    passphrase,
    ...(apply ? { apply: true as const } : {}),
    ...(session.identityMode ? { identityMode: session.identityMode } : {}),
    ...(session.auditLogMode ? { auditLogMode: session.auditLogMode } : {}),
  };
}

function customId(action: "passphrase" | "apply" | "cancel" | "confirm", sessionId: string): string {
  return `${SYSTEM_RESTORE_PREFIX}${action}:${sessionId}`;
}

function parseCustomId(value: string): { action: string; sessionId: string } | null {
  const match = /^system-restore:(passphrase|apply|cancel|confirm):([\w-]{1,32})$/.exec(value);
  return match ? { action: match[1] as string, sessionId: match[2] as string } : null;
}

function describeChoices(session: SystemRestoreSession): string {
  const label = (choice: RestoreChoice | null): string => (choice === "adopt-backup" ? "adopt the backup's" : choice === "keep-current" ? "keep this server's" : "not chosen");
  return `Battlegroup identity: ${label(session.identityMode)} · Admin audit log: ${label(session.auditLogMode)}`;
}

function card(title: string, body: string, color: number, footer?: string): ContainerBuilder {
  const panel = new ContainerBuilder()
    .setAccentColor(color)
    .addTextDisplayComponents((text) => text.setContent(`## ${title}`))
    .addSeparatorComponents((separator) => separator.setSpacing(SeparatorSpacingSize.Small))
    .addTextDisplayComponents((text) => text.setContent(truncateDiscordText(body, 3_000)));
  if (footer) panel.addTextDisplayComponents((text) => text.setContent(truncateDiscordText(`-# ${footer}`, 600)));
  return panel;
}

function sessionGone(): string {
  return "This restore session has ended (it expired, was cancelled, or the bot restarted). Nothing was changed. Run `/backup restore-system` again to start over.";
}

async function audit(interaction: ChatInputCommandInteraction | ButtonInteraction | ModalSubmitInteraction, title: string, session: SystemRestoreSession, outcome: string): Promise<void> {
  try {
    await interaction.client.auditLogger?.send(title, [
      `**Operator:** ${interaction.user.tag} (${interaction.user.id})`,
      `**Guild:** ${interaction.guild?.name ?? "Unknown"} (${interaction.guildId ?? "Unknown"})`,
      `**Archive:** \`${session.name}\``,
      `**Choices:** ${describeChoices(session)}`,
      `**Outcome:** ${truncateDiscordText(outcome, 500)}`,
    ], [], "system");
  } catch (error: unknown) {
    scopedLogger(container.logger, "BACKUPS").warn("Unable to write the system restore audit entry.", error);
  }
}

/** `/backup restore-system`: open the passphrase form. Nothing is sent to the Console yet. */
async function startSystemRestore(interaction: ChatInputCommandInteraction): Promise<void> {
  const name = validateArchiveName(interaction.options.getString("backup", true));
  if (!name) {
    await interaction.reply({ content: "That is not a valid system backup name. Copy the exact archive name from the Console's System Backups list.", flags: MessageFlags.Ephemeral });
    return;
  }
  const session = sessions.create({
    userId: interaction.user.id,
    guildId: interaction.guildId,
    name,
    identityMode: parseChoice(interaction.options.getString("identity")),
    auditLogMode: parseChoice(interaction.options.getString("audit-log")),
  });
  const passphrase = new TextInputBuilder()
    .setCustomId("passphrase")
    .setLabel("Archive passphrase")
    .setStyle(TextInputStyle.Short)
    .setMinLength(MIN_PASSPHRASE)
    .setMaxLength(MAX_PASSPHRASE)
    .setRequired(true);
  await interaction.showModal(
    new ModalBuilder()
      .setCustomId(customId("passphrase", session.id))
      .setTitle("Preview system restore")
      .addComponents(new ActionRowBuilder<TextInputBuilder>().addComponents(passphrase)),
  );
}

async function handleSystemRestoreButton(interaction: ButtonInteraction): Promise<void> {
  const parsed = parseCustomId(interaction.customId);
  const session = parsed ? sessions.get(parsed.sessionId) : null;
  if (!parsed || !session || session.state !== "previewed") {
    await interaction.update({ ...createV2Response([card("Restore session ended", sessionGone(), PANEL_COLORS.neutral)], [], RESPONSE_BANNER), allowedMentions: { parse: [] } });
    return;
  }
  if (session.userId !== interaction.user.id || !canRestoreSystemBackups(interaction.member)) {
    await interaction.reply({ content: "Only the staff member who ran this preview, with a role allowed to restore system backups, can use these controls.", flags: MessageFlags.Ephemeral });
    return;
  }

  if (parsed.action === "cancel") {
    sessions.delete(session.id);
    await interaction.update({ ...createV2Response([card("Restore cancelled", `Nothing was changed. The preview of \`${session.name}\` was discarded.`, PANEL_COLORS.neutral)], [], RESPONSE_BANNER), allowedMentions: { parse: [] } });
    await audit(interaction, "System backup restore cancelled", session, "Cancelled after the preview.");
    return;
  }

  const confirmation = new TextInputBuilder()
    .setCustomId("archive")
    .setLabel("Type the archive name to confirm")
    .setPlaceholder(truncateDiscordText(session.name, 100))
    .setStyle(TextInputStyle.Short)
    .setMaxLength(MAX_ARCHIVE_NAME)
    .setRequired(true);
  await interaction.showModal(
    new ModalBuilder()
      .setCustomId(customId("confirm", session.id))
      .setTitle("Apply system restore")
      .addComponents(new ActionRowBuilder<TextInputBuilder>().addComponents(confirmation)),
  );
}

async function handleSystemRestoreModal(interaction: ModalSubmitInteraction): Promise<void> {
  const parsed = parseCustomId(interaction.customId);
  const session = parsed ? sessions.get(parsed.sessionId) : null;
  if (!parsed || !session) {
    await interaction.reply({ content: sessionGone(), flags: MessageFlags.Ephemeral });
    return;
  }
  if (session.userId !== interaction.user.id || !canRestoreSystemBackups(interaction.member)) {
    await interaction.reply({ content: "Only the staff member who started this restore, with a role allowed to restore system backups, can continue it.", flags: MessageFlags.Ephemeral });
    return;
  }
  if (parsed.action === "passphrase") await runPreview(interaction, session);
  else if (parsed.action === "confirm") await runApply(interaction, session);
  else await interaction.reply({ content: sessionGone(), flags: MessageFlags.Ephemeral });
}

async function runPreview(interaction: ModalSubmitInteraction, session: SystemRestoreSession): Promise<void> {
  if (session.state !== "pending") {
    await interaction.reply({ content: "This restore was already previewed. Use the buttons on the preview, or run `/backup restore-system` again.", flags: MessageFlags.Ephemeral });
    return;
  }
  const passphrase = validatePassphrase(interaction.fields.getTextInputValue("passphrase"));
  if (!passphrase) {
    sessions.delete(session.id);
    await interaction.reply({ content: `The passphrase must be ${MIN_PASSPHRASE}-${MAX_PASSPHRASE} characters on one line. Nothing was sent to the Console.`, flags: MessageFlags.Ephemeral });
    return;
  }

  session.state = "previewing";
  await interaction.deferReply({ flags: MessageFlags.Ephemeral });
  try {
    const response = await container.client.duneApi.call("POST", SYSTEM_RESTORE_ROUTE, {
      routeParams: { name: session.name },
      body: buildRestoreBody(session, passphrase, false),
      timeoutMs: PREVIEW_TIMEOUT_MS,
    });
    sessions.markPreviewed(session, passphrase);
    const expires = Math.floor(session.expiresAt / 1_000);
    const panel = card(
      `Preview of \`${session.name}\``,
      `${formatBackupResponse(response)}\n\n**Nothing has changed yet.** Applying replaces the game database, \`.env\`, \`runtime/generated\` and \`runtime/secrets\` with the archive's copies, then leaves the game services stopped. The Console keeps a safety copy of what it replaces.`,
      PANEL_COLORS.warning,
      `${describeChoices(session)} · Apply closes <t:${expires}:R>`,
    ).addActionRowComponents(
      new ActionRowBuilder<ButtonBuilder>().addComponents(
        new ButtonBuilder().setCustomId(customId("apply", session.id)).setLabel("Apply restore").setStyle(ButtonStyle.Danger),
        new ButtonBuilder().setCustomId(customId("cancel", session.id)).setLabel("Cancel").setStyle(ButtonStyle.Secondary),
      ),
    );
    await interaction.editReply({ ...createV2Response([panel], [], RESPONSE_BANNER), allowedMentions: { parse: [] } });
    await audit(interaction, "System backup restore previewed", session, "Preview succeeded; waiting for apply or cancel.");
  } catch (error: unknown) {
    sessions.delete(session.id);
    const detail = error instanceof Error ? error.message : "The Console did not provide an error message.";
    scopedLogger(container.logger, "BACKUPS").warn(`System restore preview of ${session.name} failed.`, { status: error instanceof DuneConsoleApiError ? error.status : null });
    await interaction.editReply({ ...createV2Response([card("Preview failed", `${detail}\n\nNothing was changed and no restore can be applied from this attempt.`, PANEL_COLORS.danger)], [], RESPONSE_BANNER), allowedMentions: { parse: [] } });
    await audit(interaction, "System backup restore preview failed", session, detail);
  }
}

async function runApply(interaction: ModalSubmitInteraction, session: SystemRestoreSession): Promise<void> {
  if (session.state !== "previewed" || !session.passphrase) {
    await interaction.reply({ content: session.state === "applying" ? "This restore is already being applied." : sessionGone(), flags: MessageFlags.Ephemeral });
    return;
  }
  // Dev note: Typing the archive name is the restore's weirding way: slow is smooth, smooth is not overwriting the wrong world.
  if (interaction.fields.getTextInputValue("archive").trim() !== session.name) {
    await interaction.reply({ content: "The archive name did not match, so nothing was applied. The preview is still open; press **Apply restore** again to retry.", flags: MessageFlags.Ephemeral });
    return;
  }

  session.state = "applying";
  const passphrase = session.passphrase;
  if (interaction.isFromMessage()) await interaction.deferUpdate();
  else await interaction.deferReply({ flags: MessageFlags.Ephemeral });
  await interaction.editReply({ ...createV2Response([card(`Restoring \`${session.name}\``, "The Console is applying the restore. This can take several minutes; do not start another restore or backup meanwhile.", PANEL_COLORS.warning)], [], RESPONSE_BANNER), allowedMentions: { parse: [] } });

  try {
    // A destructive mutation: DuneConsoleClient never retries non-GET requests.
    const response = await container.client.duneApi.call("POST", SYSTEM_RESTORE_ROUTE, {
      routeParams: { name: session.name },
      body: buildRestoreBody(session, passphrase, true),
      timeoutMs: APPLY_TIMEOUT_MS,
    });
    sessions.delete(session.id);
    await interaction.editReply({
      ...createV2Response([
        card(
          `Restored \`${session.name}\``,
          `${formatBackupResponse(response)}\n\n**Next steps:** the game services are stopped. Check the report above, then start the server with \`/server start\`. The Console restarts itself to load the restored \`.env\`, so Console commands may fail for a minute, and if the restore changed the Console API key the bot needs the new one.`,
          PANEL_COLORS.success,
        ),
      ], [], RESPONSE_BANNER),
      allowedMentions: { parse: [] },
    });
    await audit(interaction, "System backup restored", session, "Apply succeeded.");
  } catch (error: unknown) {
    const detail = error instanceof Error ? error.message : "The Console did not provide an error message.";
    const status = error instanceof DuneConsoleApiError ? error.status : null;
    // The Console keeps a preview after a failed restore, so a retry is allowed. A 409 means the preview itself is no longer valid.
    const retryable = status !== 409 && sessions.get(session.id) !== null;
    if (retryable) session.state = "previewed";
    else sessions.delete(session.id);
    scopedLogger(container.logger, "BACKUPS").error(`System restore apply of ${session.name} failed.`, { status });
    const panel = card(
      "Restore failed",
      `${detail}\n\n${retryable ? "The Console reported the failure before or during the restore. Its preview stays valid, so you can retry while this session is open." : "Run `/backup restore-system` again to preview the archive before another attempt."}`,
      PANEL_COLORS.danger,
    );
    if (retryable) {
      panel.addActionRowComponents(
        new ActionRowBuilder<ButtonBuilder>().addComponents(
          new ButtonBuilder().setCustomId(customId("apply", session.id)).setLabel("Retry apply").setStyle(ButtonStyle.Danger),
          new ButtonBuilder().setCustomId(customId("cancel", session.id)).setLabel("Cancel").setStyle(ButtonStyle.Secondary),
        ),
      );
    }
    await interaction.editReply({ ...createV2Response([panel], [], RESPONSE_BANNER), allowedMentions: { parse: [] } });
    await audit(interaction, "System backup restore failed", session, `${status ?? "network"}: ${detail}`);
  }
}

export {
  APPLY_TIMEOUT_MS,
  PREVIEW_TIMEOUT_MS,
  RESTORE_CHOICES,
  SESSION_TTL_MS,
  SYSTEM_RESTORE_PREFIX,
  SYSTEM_RESTORE_ROLE_KEYS,
  SYSTEM_RESTORE_ROUTE,
  SystemRestoreSessions,
  buildRestoreBody,
  canRestoreSystemBackups,
  handleSystemRestoreButton,
  handleSystemRestoreModal,
  parseCustomId,
  sessions as systemRestoreSessions,
  startSystemRestore,
  validateArchiveName,
  validatePassphrase,
};
export type { RestoreChoice, SystemRestoreSession };
