import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ call: vi.fn(), send: vi.fn() }));
vi.mock("@sapphire/framework", () => ({
  container: { client: { duneApi: { call: mocks.call } }, logger: { debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn(), fatal: vi.fn() } },
}));

import { DuneConsoleApiError } from "../../../../src/infrastructure/http/dune-console/DuneConsoleClient.js";
import { data as restoreSystemData } from "../../../../src/command-actions/server/backups/restore-system-backup.js";
import { isKnownComponentInteraction } from "../../../../src/support/interactions/componentCustomIds.js";
import {
  SESSION_TTL_MS,
  SYSTEM_RESTORE_ROLE_KEYS,
  SystemRestoreSessions,
  canRestoreSystemBackups,
  handleSystemRestoreButton,
  handleSystemRestoreModal,
  parseCustomId,
  startSystemRestore,
  systemRestoreSessions,
  validateArchiveName,
  validatePassphrase,
} from "../../../../src/modules/server/backups/systemRestore.js";

const OWNER = "100000000000000001";
const ARCHIVE = "system-2026-12-12T04-30-00.tar.gz.enc";
const PASSPHRASE = "correct horse battery";
const owner = { roles: [OWNER] };

function client() {
  return { auditLogger: { send: mocks.send } };
}

function slash(options: { backup?: string; identity?: string | null; auditLog?: string | null; userId?: string } = {}) {
  const values: Record<string, string | null> = { backup: options.backup ?? ARCHIVE, identity: options.identity ?? null, "audit-log": options.auditLog ?? null };
  return {
    user: { id: options.userId ?? "staff-1", tag: "staff#0001" },
    guildId: "guild",
    guild: { name: "Arrakis" },
    client: client(),
    options: { getString: (name: string) => values[name] ?? null },
    showModal: vi.fn().mockResolvedValue(undefined),
    reply: vi.fn().mockResolvedValue(undefined),
  };
}

function modal(customId: string, fields: Record<string, string>, extra: { userId?: string; member?: unknown; fromMessage?: boolean } = {}) {
  return {
    customId,
    user: { id: extra.userId ?? "staff-1", tag: "staff#0001" },
    member: extra.member ?? owner,
    guildId: "guild",
    guild: { name: "Arrakis" },
    client: client(),
    fields: { getTextInputValue: (name: string) => fields[name] ?? "" },
    isFromMessage: () => extra.fromMessage ?? true,
    reply: vi.fn().mockResolvedValue(undefined),
    deferReply: vi.fn().mockResolvedValue(undefined),
    deferUpdate: vi.fn().mockResolvedValue(undefined),
    editReply: vi.fn().mockResolvedValue(undefined),
  };
}

function button(customId: string, extra: { userId?: string; member?: unknown } = {}) {
  return {
    customId,
    user: { id: extra.userId ?? "staff-1", tag: "staff#0001" },
    member: extra.member ?? owner,
    guildId: "guild",
    guild: { name: "Arrakis" },
    client: client(),
    reply: vi.fn().mockResolvedValue(undefined),
    update: vi.fn().mockResolvedValue(undefined),
    showModal: vi.fn().mockResolvedValue(undefined),
  };
}

function modalCustomId(subject: { showModal: ReturnType<typeof vi.fn> }): string {
  const built = subject.showModal.mock.calls[0]?.[0] as { toJSON(): { custom_id: string } };
  return built.toJSON().custom_id;
}

async function startAndPreview(options: Parameters<typeof slash>[0] = {}): Promise<string> {
  const command = slash(options);
  await startSystemRestore(command as never);
  const passphraseId = modalCustomId(command);
  mocks.call.mockResolvedValueOnce({ message: "Preview: database, .env, runtime/generated and runtime/secrets would be replaced." });
  await handleSystemRestoreModal(modal(passphraseId, { passphrase: PASSPHRASE }, { fromMessage: false }) as never);
  return parseCustomId(passphraseId)!.sessionId;
}

function renderedText(call: unknown): string {
  return JSON.stringify(call);
}

describe("system backup restore from Discord", () => {
  beforeEach(() => {
    vi.stubEnv("OWNER_ROLE_ID", OWNER);
    mocks.call.mockReset();
    mocks.send.mockReset().mockResolvedValue(undefined);
  });
  afterEach(() => vi.unstubAllEnvs());

  it("registers /backup restore-system with the archive name and the two Console choices", () => {
    const json = restoreSystemData.toJSON();
    expect(json.name).toBe("restore-system-backup");
    expect(json.options?.map((option) => option.name)).toEqual(["backup", "identity", "audit-log"]);
    expect(json.options?.[1]).toMatchObject({ required: false, choices: [{ value: "adopt-backup" }, { value: "keep-current" }] });
  });

  it("lets only the Owner role restore", () => {
    expect(SYSTEM_RESTORE_ROLE_KEYS).toEqual(["OWNER_ROLE_ID"]);
    expect(canRestoreSystemBackups({ roles: [OWNER] })).toBe(true);
    expect(canRestoreSystemBackups({ roles: { cache: new Map([[OWNER, {}]]) } })).toBe(true);
    expect(canRestoreSystemBackups({ roles: ["head-admin"] })).toBe(false);
    expect(canRestoreSystemBackups(null)).toBe(false);
    expect(canRestoreSystemBackups({ roles: [OWNER] }, {})).toBe(false);
  });

  it("validates archive names and passphrases the way the Console does", () => {
    expect(validateArchiveName(`  ${ARCHIVE} `)).toBe(ARCHIVE);
    for (const bad of ["", "..", "a/b", "a\\b", "a`b", "a\nb", "x".repeat(256)]) expect(validateArchiveName(bad)).toBeNull();
    expect(validatePassphrase(PASSPHRASE)).toBe(PASSPHRASE);
    expect(validatePassphrase("too short")).toBeNull();
    expect(validatePassphrase("twelve chars\nmore")).toBeNull();
    expect(validatePassphrase("x".repeat(1_025))).toBeNull();
  });

  it("routes its buttons and modals", () => {
    expect(isKnownComponentInteraction({ isButton: () => true, customId: "system-restore:apply:abc" } as never)).toBe(true);
    expect(isKnownComponentInteraction({ isButton: () => false, isAnySelectMenu: () => false, isModalSubmit: () => true, customId: "system-restore:confirm:abc" } as never)).toBe(true);
    expect(parseCustomId("system-restore:apply:abc_DEF-1")).toEqual({ action: "apply", sessionId: "abc_DEF-1" });
    expect(parseCustomId("system-restore:delete:abc")).toBeNull();
  });

  it("refuses an unsafe archive name before opening the passphrase form", async () => {
    const command = slash({ backup: "../etc" });
    await startSystemRestore(command as never);
    expect(command.showModal).not.toHaveBeenCalled();
    expect(command.reply).toHaveBeenCalledOnce();
    expect(mocks.call).not.toHaveBeenCalled();
  });

  it("previews without apply, then applies only after the archive name is typed", async () => {
    const sessionId = await startAndPreview({ identity: "keep-current" });
    expect(mocks.call).toHaveBeenCalledWith("POST", "/api/backups/system/{name}/restore", expect.objectContaining({
      routeParams: { name: ARCHIVE },
      body: { passphrase: PASSPHRASE, identityMode: "keep-current" },
    }));
    expect(mocks.send).toHaveBeenCalledWith("System backup restore previewed", expect.any(Array), [], "system");
    expect(JSON.stringify(mocks.send.mock.calls)).not.toContain(PASSPHRASE);

    const apply = button(`system-restore:apply:${sessionId}`);
    await handleSystemRestoreButton(apply as never);
    const confirmId = modalCustomId(apply);
    expect(confirmId).toBe(`system-restore:confirm:${sessionId}`);

    const wrong = modal(confirmId, { archive: "other.tar.gz.enc" });
    await handleSystemRestoreModal(wrong as never);
    expect(mocks.call).toHaveBeenCalledTimes(1);
    expect(wrong.reply).toHaveBeenCalledOnce();

    mocks.call.mockResolvedValueOnce({ message: "Restored." });
    const confirm = modal(confirmId, { archive: ARCHIVE });
    await handleSystemRestoreModal(confirm as never);
    expect(confirm.deferUpdate).toHaveBeenCalledOnce();
    expect(mocks.call).toHaveBeenLastCalledWith("POST", "/api/backups/system/{name}/restore", expect.objectContaining({
      body: { passphrase: PASSPHRASE, apply: true, identityMode: "keep-current" },
    }));
    expect(renderedText(confirm.editReply.mock.calls.at(-1))).toContain("/server start");
    expect(systemRestoreSessions.get(sessionId)).toBeNull();
    expect(mocks.send).toHaveBeenCalledWith("System backup restored", expect.any(Array), [], "system");
  });

  it("keeps the preview bound to the member who ran it and rechecks the role", async () => {
    const sessionId = await startAndPreview();
    const stranger = button(`system-restore:apply:${sessionId}`, { userId: "staff-2" });
    await handleSystemRestoreButton(stranger as never);
    expect(stranger.showModal).not.toHaveBeenCalled();
    expect(stranger.reply).toHaveBeenCalledOnce();

    const demoted = button(`system-restore:apply:${sessionId}`, { member: { roles: [] } });
    await handleSystemRestoreButton(demoted as never);
    expect(demoted.showModal).not.toHaveBeenCalled();

    const otherConfirm = modal(`system-restore:confirm:${sessionId}`, { archive: ARCHIVE }, { userId: "staff-2" });
    await handleSystemRestoreModal(otherConfirm as never);
    expect(mocks.call).toHaveBeenCalledTimes(1);
  });

  it("cancels a preview and forgets it", async () => {
    const sessionId = await startAndPreview();
    const cancel = button(`system-restore:cancel:${sessionId}`);
    await handleSystemRestoreButton(cancel as never);
    expect(cancel.update).toHaveBeenCalledOnce();
    expect(systemRestoreSessions.get(sessionId)).toBeNull();
    const late = button(`system-restore:apply:${sessionId}`);
    await handleSystemRestoreButton(late as never);
    expect(late.showModal).not.toHaveBeenCalled();
  });

  it("offers no apply after a failed preview", async () => {
    const command = slash();
    await startSystemRestore(command as never);
    const passphraseId = modalCustomId(command);
    mocks.call.mockRejectedValueOnce(new DuneConsoleApiError("Wrong passphrase.", 400));
    const submit = modal(passphraseId, { passphrase: PASSPHRASE }, { fromMessage: false });
    await handleSystemRestoreModal(submit as never);
    expect(renderedText(submit.editReply.mock.calls[0])).toContain("Wrong passphrase.");
    expect(renderedText(submit.editReply.mock.calls[0])).not.toContain("system-restore:apply");
    expect(systemRestoreSessions.get(parseCustomId(passphraseId)!.sessionId)).toBeNull();
  });

  it("allows a retry after a failed apply but not after a 409", async () => {
    const sessionId = await startAndPreview();
    mocks.call.mockRejectedValueOnce(new DuneConsoleApiError("Database restore failed.", 500));
    const first = modal(`system-restore:confirm:${sessionId}`, { archive: ARCHIVE });
    await handleSystemRestoreModal(first as never);
    expect(systemRestoreSessions.get(sessionId)?.state).toBe("previewed");
    expect(renderedText(first.editReply.mock.calls.at(-1))).toContain("Retry apply");

    mocks.call.mockRejectedValueOnce(new DuneConsoleApiError("The preview has expired.", 409));
    const second = modal(`system-restore:confirm:${sessionId}`, { archive: ARCHIVE });
    await handleSystemRestoreModal(second as never);
    expect(systemRestoreSessions.get(sessionId)).toBeNull();
    expect(renderedText(second.editReply.mock.calls.at(-1))).not.toContain("Retry apply");
  });

  it("expires sessions before the Console's 15-minute preview window and wipes the passphrase", () => {
    let now = 1_000;
    const store = new SystemRestoreSessions(() => now);
    const session = store.create({ userId: "u", guildId: "g", name: ARCHIVE, identityMode: null, auditLogMode: null });
    store.markPreviewed(session, PASSPHRASE);
    expect(SESSION_TTL_MS).toBeLessThan(15 * 60_000);
    now += SESSION_TTL_MS + 1;
    expect(store.get(session.id)).toBeNull();
    expect(session.passphrase).toBeNull();
  });

  it("keeps one session per member", () => {
    const store = new SystemRestoreSessions(() => 0);
    const first = store.create({ userId: "u", guildId: "g", name: ARCHIVE, identityMode: null, auditLogMode: null });
    store.create({ userId: "u", guildId: "g", name: ARCHIVE, identityMode: null, auditLogMode: null });
    expect(store.get(first.id)).toBeNull();
    expect(store.size).toBe(1);
  });
});
