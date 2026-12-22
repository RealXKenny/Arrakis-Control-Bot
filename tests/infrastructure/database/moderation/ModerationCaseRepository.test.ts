import type { Pool } from "pg";
import { describe, expect, it, vi } from "vitest";

import { ModerationCaseRepository } from "../../../../src/infrastructure/database/moderation/ModerationCaseRepository.js";

const row = { case_number: 4, guild_id: "g", action: "kick" as const, user_id: "u", moderator_id: "m", reason: "Spam", detail: "", created_at: new Date(1_000) };
const entry = { guildId: "g", action: "kick" as const, userId: "u", moderatorId: "m", reason: "Spam", detail: "" };

const connection = (fail = false) => ({
  query: vi.fn((sql: string, _values?: unknown[]) => {
    void _values;
    if (sql.trimStart().startsWith("INSERT")) return fail ? Promise.reject(new Error("down")) : Promise.resolve({ rows: [row] });
    return Promise.resolve({ rows: [] });
  }),
  release: vi.fn(),
});

describe("moderation case storage", () => {
  it("creates its table idempotently", async () => {
    const query = vi.fn().mockResolvedValue({ rows: [] });
    await new ModerationCaseRepository({ query } as unknown as Pool).initialize();
    expect(query.mock.calls[0]![0]).toContain("CREATE TABLE IF NOT EXISTS bot_moderation_cases");
    expect(query.mock.calls[0]![0]).toContain("PRIMARY KEY (guild_id, case_number)");
  });

  it("takes the next number for the server under a lock", async () => {
    const client = connection();
    const saved = await new ModerationCaseRepository({ connect: () => Promise.resolve(client) } as unknown as Pool).add(entry);
    expect(saved).toEqual({ ...entry, number: 4, createdAt: new Date(1_000) });
    const statements = client.query.mock.calls.map(([sql]) => sql);
    expect(statements[0]).toBe("BEGIN");
    expect(statements[1]).toContain("pg_advisory_xact_lock");
    expect(statements[2]).toContain("COALESCE(MAX(case_number), 0) + 1");
    expect(statements[3]).toBe("COMMIT");
    expect(client.release).toHaveBeenCalledWith(false);
  });

  it("rolls back and releases when the insert fails", async () => {
    const client = connection(true);
    await expect(new ModerationCaseRepository({ connect: () => Promise.resolve(client) } as unknown as Pool).add(entry)).rejects.toThrow("down");
    expect(client.query.mock.calls.map(([sql]) => sql)).toContain("ROLLBACK");
    expect(client.release).toHaveBeenCalledWith(false);
  });

  it("reads one case only from the asking server", async () => {
    const query = vi.fn().mockResolvedValue({ rows: [] });
    expect(await new ModerationCaseRepository({ query } as unknown as Pool).find("g", 9)).toBeNull();
    expect(query.mock.calls[0]![1]).toEqual(["g", 9]);
  });

  it("adds evidence only to a case that exists and has room", async () => {
    const answers = [{ rows: [] }, { rows: [row] }, { rows: [], rowCount: 1 }, { rows: [row] }, { rows: [], rowCount: 0 }];
    const query = vi.fn(() => Promise.resolve(answers.shift()));
    const storage = new ModerationCaseRepository({ query } as unknown as Pool);
    await expect(storage.addEvidence("g", 9, "m", "link")).resolves.toBe("missing");
    await expect(storage.addEvidence("g", 4, "m", "link")).resolves.toBe("added");
    await expect(storage.addEvidence("g", 4, "m", "link")).resolves.toBe("full");
  });
});
