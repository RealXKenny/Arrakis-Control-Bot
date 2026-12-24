import { describe, expect, it, vi } from "vitest";

import { loadIceBuybackConfig } from "../../../src/infrastructure/config/iceBuyback.js";
import { IceBuybackService } from "../../../src/modules/market/iceBuyback.js";

const databaseUrl = "postgresql://dune:secret@127.0.0.1:15432/dune";

describe("ICE_BUYBACK_PRICE", () => {
  it("is off until a price is set", () => {
    for (const price of [undefined, "", "0", "off"]) expect(loadIceBuybackConfig({ ICE_BUYBACK_PRICE: price })).toBeUndefined();
  });

  it("needs a whole price and the game database", () => {
    expect(loadIceBuybackConfig({ ICE_BUYBACK_PRICE: "25", GAME_DATABASE_URL: databaseUrl })).toEqual({ maxUnitPrice: 25, databaseUrl });
    expect(() => loadIceBuybackConfig({ ICE_BUYBACK_PRICE: "2.5", GAME_DATABASE_URL: databaseUrl })).toThrow(/ICE_BUYBACK_PRICE/);
    expect(() => loadIceBuybackConfig({ ICE_BUYBACK_PRICE: "25" })).toThrow(/GAME_DATABASE_URL/);
  });
});

describe("ice buyback sweeps", () => {
  const client = { shard: null } as never;
  const config = { databaseUrl, maxUnitPrice: 25 };

  it("buys at the configured price and logs each purchase", async () => {
    const storage = { buy: vi.fn().mockResolvedValue([{ orderId: "7", seller: "42", units: 500, unitPrice: 20 }]), close: vi.fn() };
    const log = { info: vi.fn(), error: vi.fn() };
    expect(await new IceBuybackService(client, storage, config, log).run()).toBe(1);
    expect(storage.buy).toHaveBeenCalledWith(25);
    expect(log.info).toHaveBeenCalledWith(expect.stringContaining("500 Processed Ice"));
  });

  it("says it connected once, and again after a failure", async () => {
    const storage = { buy: vi.fn().mockResolvedValue([]), close: vi.fn() };
    const log = { info: vi.fn(), error: vi.fn() };
    const service = new IceBuybackService(client, storage, config, log);
    await service.run();
    await service.run();
    expect(log.info).toHaveBeenCalledTimes(1);
    expect(log.info).toHaveBeenCalledWith(expect.stringContaining("Connected to the Dune game database"));
    expect(log.info).not.toHaveBeenCalledWith(expect.stringContaining("secret"));
    storage.buy.mockRejectedValueOnce(new Error("down"));
    await service.run();
    await service.run();
    expect(log.info).toHaveBeenCalledTimes(2);
  });

  it("logs a failing database once, not every minute", async () => {
    const storage = { buy: vi.fn().mockRejectedValue(new Error("down")), close: vi.fn() };
    const log = { info: vi.fn(), error: vi.fn() };
    const service = new IceBuybackService(client, storage, config, log);
    await service.run();
    await service.run();
    expect(log.error).toHaveBeenCalledTimes(1);
  });
});
