import { describe, expect, it, vi } from "vitest";

import { DashboardAdventClient, parseAdvent } from "../../../../src/infrastructure/http/dashboard/DashboardAdventClient.js";

const DEC_1 = Date.UTC(2026, 11, 1, 5);
const door = (day: number, open: boolean, name = "Cup of Water") => ({ day, open, opensAt: DEC_1 + (day - 1) * 86_400_000, gift: open ? { itemId: "X", name, quantity: 10, image: null } : null, claim: null });
const body = (opened: number) => ({
  ok: true, year: 2026, phase: "open", startsAt: DEC_1, endsAt: DEC_1 + 31 * 86_400_000, opened, nextDay: opened + 1,
  nextOpensAt: DEC_1 + opened * 86_400_000, enabled: true, deliveryReady: true,
  doors: Array.from({ length: 25 }, (_, index) => door(index + 1, index < opened)),
});

describe("dashboard advent client", () => {
  it("keeps only opened doors' gifts and strips markdown from item names", () => {
    const parsed = parseAdvent({ ...body(3), doors: [door(1, true, "**[x](https://evil)** @everyone"), door(2, true), door(4, false), { day: 3, open: true, gift: { name: "", quantity: 1 } }] });
    expect(parsed).toMatchObject({ phase: "open", opened: 3, nextDay: 4 });
    expect(parsed.gifts).toEqual([{ day: 1, name: "xhttps://evil everyone", quantity: 10 }, { day: 2, name: "Cup of Water", quantity: 10 }]);
    expect(() => parseAdvent({ ok: true, phase: "soon", doors: [] })).toThrow("Invalid dashboard advent response");
  });

  it("only accepts an HTTPS dashboard origin", () => {
    expect(() => new DashboardAdventClient("http://dashboard.example")).toThrow();
    expect(new DashboardAdventClient("https://dashboard.example").origin).toBe("https://dashboard.example");
  });

  it("caches for a minute, re-reads as soon as the next door opens, and serves stale data when the dashboard fails", async () => {
    let now = DEC_1 + 2 * 86_400_000 + 3_600_000;
    const fetcher = vi.fn()
      .mockResolvedValueOnce(new Response(JSON.stringify(body(3))))
      .mockResolvedValueOnce(new Response(JSON.stringify(body(4))))
      .mockRejectedValue(new Error("down"));
    const client = new DashboardAdventClient("https://dashboard.example", () => now, fetcher as unknown as typeof fetch);
    expect((await client.getAdvent()).opened).toBe(3);
    expect(fetcher.mock.calls[0][0].toString()).toBe("https://dashboard.example/api/v2/advent?view=public");
    now += 30_000;
    await client.getAdvent();
    expect(fetcher).toHaveBeenCalledTimes(1);
    now = DEC_1 + 3 * 86_400_000 + 1_000;
    expect((await client.getAdvent()).opened).toBe(4);
    now += 120_000;
    expect(await client.getAdvent()).toMatchObject({ stale: true, opened: 4 });
  });
});
