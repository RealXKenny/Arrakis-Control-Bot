import type { Pool } from "pg";
import { describe, expect, it, vi } from "vitest";

import { BotControlRepository } from "../../../../src/infrastructure/database/control/BotControlRepository.js";

describe("bot module switch storage", () => {
  it("creates its one-row table idempotently and reads the saved switches", async () => {
    const query = vi.fn().mockResolvedValueOnce({ rows: [] }).mockResolvedValueOnce({ rows: [] }).mockResolvedValueOnce({ rows: [{ revision: "7", paused: ["chatbot"] }] });
    const storage = new BotControlRepository({ query } as unknown as Pool);
    await storage.initialize();
    expect(query.mock.calls[0][0]).toContain("CREATE TABLE IF NOT EXISTS bot_module_switches");
    expect(await storage.load()).toBeNull();
    expect(await storage.load()).toEqual({ revision: 7, paused: ["chatbot"] });
  });

  it("saves with a parameterized upsert on the single row", async () => {
    const query = vi.fn().mockResolvedValue({ rows: [], rowCount: 1 });
    await new BotControlRepository({ query } as unknown as Pool).save({ revision: 3, paused: ["leveling", "honeypot"] });
    expect(query).toHaveBeenLastCalledWith(expect.stringContaining("ON CONFLICT (id) DO UPDATE"), [3, ["leveling", "honeypot"]]);
  });
});
