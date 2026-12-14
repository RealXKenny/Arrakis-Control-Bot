import { Collection, MessageFlags } from "discord.js";
import { describe, expect, it, vi } from "vitest";

import { attachRequestId } from "../../../../src/infrastructure/http/dashboard/dashboardRequest.js";
import { BaseImportRefusedError, BaseImportUnavailableError, MAX_BASE_FILE_BYTES, type BaseImportResult } from "../../../../src/infrastructure/http/dashboard/DashboardBaseBackupsClient.js";
import { BaseFileError, baseImportErrorReply, baseImportReply, readBaseFile, runBaseImport } from "../../../../src/modules/players/bases/baseImport.js";
import { buildBaseImportPanel } from "../../../../src/modules/players/bases/baseImportPanel.js";
import { execute } from "../../../../src/interaction-handlers/players/bases/base-import-modal.js";
import { countComponents, countDisplayableText } from "../../../../src/shared/discord/discordLimits.js";

const URL_OK = "https://cdn.discordapp.com/ephemeral-attachments/1/2/base.json";
const base = { base_id: "7001", x: 1, y: 2, z: 3, instances: [], placeables: [] };
const serving = (body: string | Uint8Array<ArrayBuffer>, init: ResponseInit = {}) => vi.fn(() => Promise.resolve(new Response(body, init))) as unknown as typeof fetch;
const result: BaseImportResult = {
  record: { status: "imported", name: "Sietch Tabr", message: "Added to your base backups. Use the base backup tool in game to place it." },
  warnings: ["totem-yaw", "something-new"],
  stats: { pieces: 12, placeables: 3, entries: 20 },
  url: "https://dashboard.example.com/base-backups",
};

describe("readBaseFile", () => {
  it("reads one JSON object from Discord's CDN", async () => {
    const fetcher = serving(JSON.stringify(base));
    await expect(readBaseFile({ name: "Base.JSON", url: URL_OK, size: 10 }, fetcher)).resolves.toEqual(base);
    expect(fetcher).toHaveBeenCalledWith(new URL(URL_OK), expect.objectContaining({ redirect: "error" }));
  });

  it.each([
    [{ name: "base.txt", url: URL_OK }, "Upload the base as a .json file."],
    [{ name: "base.json", url: URL_OK, size: MAX_BASE_FILE_BYTES + 1 }, "The file is larger than 64 MiB."],
    [{ name: "base.json", url: "https://example.com/base.json" }, "Unable to download the uploaded file. Try again."],
    [null, "Unable to read the uploaded file."],
  ])("refuses %o before reading anything", async (file, message) => {
    const fetcher = serving("{}");
    await expect(readBaseFile(file, fetcher)).rejects.toThrow(new BaseFileError(message));
    expect(fetcher).not.toHaveBeenCalled();
  });

  it.each([
    ["[1,2]", "This file is not a base download or base backup."],
    ["{nope", "The file could not be read as JSON."],
    [new Uint8Array([123, 0, 125]), "The file could not be read as JSON."],
    ["", "The file could not be read as JSON."],
  ])("refuses content that can never be a base", async (body, message) => {
    await expect(readBaseFile({ name: "base.json", url: URL_OK }, serving(body))).rejects.toThrow(message);
  });

  it("stops reading past 64 MiB whatever the size Discord reported", async () => {
    const fetcher = serving("{}", { headers: { "content-length": String(MAX_BASE_FILE_BYTES + 1) } });
    await expect(readBaseFile({ name: "base.json", url: URL_OK, size: 1 }, fetcher)).rejects.toThrow("The file is larger than 64 MiB.");
  });
});

describe("base import replies", () => {
  it("names the base, the counts and only the warnings it knows", () => {
    const text = baseImportReply(result);
    expect(text).toContain("**Sietch Tabr** is in your base backups.");
    expect(text).toContain("12 building pieces and 3 placeables");
    expect(text).toContain("totem faces the same way");
    expect(text).not.toContain("something-new");
    expect(baseImportReply({ ...result, record: { ...result.record, status: "failed", message: "The server refused this base backup. Nothing was added." } })).toBe(
      "**Sietch Tabr** was not imported.\nThe server refused this base backup. Nothing was added.",
    );
  });

  it("explains refusals, unknown pieces, an older dashboard and a timeout", () => {
    expect(baseImportErrorReply(new BaseImportRefusedError("NOT_LINKED", "x"))).toContain("player link panel");
    expect(baseImportErrorReply(new BaseImportRefusedError("MISSING_TEMPLATES", "Unknown pieces.", ["BP_Hark_Partition"]))).toBe("Unknown pieces.\n-# Pieces the converter does not know: BP_Hark_Partition");
    expect(baseImportErrorReply(new BaseImportUnavailableError("unsupported"))).toContain("newer dashboard");
    expect(baseImportErrorReply(Object.assign(new Error("t"), { name: "TimeoutError" }))).toContain("Open your base backup tool in game");
    expect(baseImportErrorReply(new Error("boom"))).toBe("Base imports are not available right now. Try again in a few minutes.");
  });

  it("adds the dashboard request id to failures, but not to refusals or unreadable files", () => {
    const tagged = <T extends Error>(error: T): T => attachRequestId(error, "bot-5a6b7c8d");
    const line = "\n-# Request id: `bot-5a6b7c8d`. Staff can find it in the bot and dashboard logs.";
    expect(baseImportErrorReply(tagged(new Error("boom")))).toBe(`Base imports are not available right now. Try again in a few minutes.${line}`);
    expect(baseImportErrorReply(tagged(Object.assign(new Error("t"), { name: "TimeoutError" })))).toMatch(/so the base is not added twice\.\n-# Request id: `bot-5a6b7c8d`/);
    expect(baseImportErrorReply(tagged(new BaseImportRefusedError("NOT_LINKED", "x")))).not.toContain("Request id");
    expect(baseImportErrorReply(tagged(new BaseFileError("The file could not be read as JSON.")))).toBe("The file could not be read as JSON.");
  });

  it("never asks the dashboard when the file cannot be read", async () => {
    const importBase = vi.fn();
    const outcome = await runBaseImport({ importBase } as never, { userId: "1", guildId: "2", username: "a", roleIds: [] }, { name: "x.png", url: URL_OK });
    expect(outcome.text).toBe("Upload the base as a .json file.");
    expect(importBase).not.toHaveBeenCalled();
  });
});

describe("Import Base panel", () => {
  it("stays within Discord's limits and links the dashboard's Base Backups page", () => {
    const panel = buildBaseImportPanel("https://dashboard.example.com").toJSON();
    expect(countComponents([panel])).toBeLessThanOrEqual(40);
    expect(countDisplayableText([panel])).toBeLessThan(4_000);
    expect(JSON.stringify(panel)).toContain('"custom_id":"base-import"');
    expect(JSON.stringify(panel)).toContain("https://dashboard.example.com/base-backups");
    expect(JSON.stringify(buildBaseImportPanel().toJSON())).not.toContain("/base-backups");
  });
});

describe("base import modal", () => {
  function interaction(dashboard: unknown, files = new Collection([["1", { name: "base.json", url: "https://example.com/x.json" }]])) {
    return {
      client: { dashboardBaseBackups: dashboard, allowedGuildIds: ["200000000000000001"], logger: { warn: vi.fn() } },
      guildId: "200000000000000001",
      channelId: "c",
      id: "i",
      user: { id: "100000000000000001", username: "muaddib" },
      member: null,
      inGuild: () => true,
      fields: { getUploadedFiles: vi.fn(() => files) },
      reply: vi.fn().mockResolvedValue(undefined),
      deferReply: vi.fn().mockResolvedValue(undefined),
      editReply: vi.fn().mockResolvedValue(undefined),
    };
  }

  it("answers privately when the dashboard is not set up", async () => {
    const i = interaction(undefined);
    await execute(i as never);
    expect(i.reply).toHaveBeenCalledWith(expect.objectContaining({ flags: MessageFlags.Ephemeral }));
    expect(i.deferReply).not.toHaveBeenCalled();
  });

  it("defers privately and answers with the reason a file was refused", async () => {
    const importBase = vi.fn();
    const i = interaction({ importBase });
    await execute(i as never);
    expect(i.deferReply).toHaveBeenCalledWith({ flags: MessageFlags.Ephemeral });
    expect(i.editReply).toHaveBeenCalledWith({ content: "Unable to download the uploaded file. Try again.", allowedMentions: { parse: [] } });
    expect(importBase).not.toHaveBeenCalled();
    expect(i.client.logger.warn).not.toHaveBeenCalled();
  });
});
