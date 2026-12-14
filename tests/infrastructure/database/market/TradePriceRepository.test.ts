import type { Pool } from "pg";
import { describe, expect, it, vi } from "vitest";
import { InMemoryTradePriceStorage, TradePriceRepository } from "../../../../src/infrastructure/database/market/TradePriceRepository.js";

describe("trade price memory", () => {
  it("reads yesterday's prices, saves today's and keeps eight days, all parameterized", async () => {
    const query = vi.fn().mockImplementation((sql: string) => Promise.resolve({ rows: sql.startsWith("SELECT") ? [{ item_key: "Spice|", lowest: "100" }] : [] }));
    const repository = new TradePriceRepository({ query } as unknown as Pool);
    const before = await repository.recordAndCompare("2026-12-14", "2026-12-13", new Map([["Spice|", "118"], ["Plastanium|3", "900"]]));
    expect(before).toEqual(new Map([["Spice|", "100"]]));
    expect(query.mock.calls[0][0]).toContain("PRIMARY KEY (item_key, day)");
    expect(query).toHaveBeenCalledWith(expect.stringContaining("WHERE day = $1::date AND item_key = ANY($2::text[])"), ["2026-12-13", ["Spice|", "Plastanium|3"]]);
    expect(query).toHaveBeenCalledWith(expect.stringContaining("ON CONFLICT (item_key, day) DO UPDATE"), ["2026-12-14", ["Spice|", "Plastanium|3"], ["118", "900"]]);
    expect(query).toHaveBeenCalledWith(expect.stringContaining("DELETE FROM bot_trade_prices"), ["2026-12-14", 8]);
    await repository.recordAndCompare("2026-12-14", "2026-12-13", new Map());
    expect(query.mock.calls.filter(([sql]) => String(sql).startsWith("CREATE TABLE"))).toHaveLength(1);
  });

  it("remembers prices in memory without a database", async () => {
    const memory = new InMemoryTradePriceStorage();
    expect(await memory.recordAndCompare("2026-12-13", "2026-12-12", new Map([["a", "10"]]))).toEqual(new Map());
    await memory.recordAndCompare("2026-12-13", "2026-12-12", new Map([["a", "12"]]));
    expect(await memory.recordAndCompare("2026-12-14", "2026-12-13", new Map([["a", "15"], ["b", "1"]]))).toEqual(new Map([["a", "12"]]));
  });
});
