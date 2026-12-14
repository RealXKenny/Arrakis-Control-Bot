import { afterEach, describe, expect, it, vi } from "vitest";

import {
  fetchHoldingsSnapshot,
  formatBuilderPage,
  formatIcePage,
  getHoldingsSnapshot,
  parseBaseProcessedIce,
  parseOwnedBaseRows,
  parseProcessedIce,
  resetHoldingsSnapshotCache,
} from "../../../../src/modules/players/leaderboard/holdingsLeaderboard.js";
import { translate } from "../../../../src/shared/i18n/botPhrases.js";

afterEach(() => resetHoldingsSnapshotCache());

type Reply = (route: string, options: { routeParams?: Record<string, string>; query?: Record<string, unknown> }) => unknown;

function console(reply: Reply) {
  return { call: vi.fn((_method: string, route: string, options: { routeParams?: Record<string, string>; query?: Record<string, unknown> } = {}) => Promise.resolve(reply(route, options))) };
}

const directory = { totalCount: 3, rows: [{ actor_id: 11, character_name: "Liet" }, { actor_id: 12, character_name: "Stilgar" }, { actor_id: 13, character_name: "Jamis" }] };

describe("Processed Ice and base builder leaderboards", () => {
  it("reads the Console replies", () => {
    expect(parseProcessedIce({ capabilities: { processedIce: true }, total: 1234 })).toBe("1234");
    expect(parseProcessedIce({ capabilities: { processedIce: false }, reason: "Unsupported" })).toBeUndefined();
    expect(parseProcessedIce({ total: "x" })).toBeNull();
    expect(parseOwnedBaseRows({ rows: [{ base_id: "5", piece_count: 300, placeable_count: 12 }, { base_id: "6", relationship: "Co-owner", piece_count: 999 }] })).toEqual({ supported: true, bases: [{ id: "5", pieces: 300, placeables: 12 }] });
    expect(parseOwnedBaseRows({ supported: false, capabilities: { bases: false } })).toEqual({ supported: false, bases: [] });
    expect(parseBaseProcessedIce({ items: [{ templateId: "ProcessedIce", quantity: 40 }, { templateId: "SolarisCoin", quantity: 9 }, { templateId: "ProcessedIce", quantity: "2" }] })).toBe("42");
  });

  it("ranks ice (carried plus owned bases) and builders (pieces across owned bases) from one crawl", async () => {
    const api = console((route, { routeParams = {} }) => {
      if (route === "/api/players") return directory;
      if (route.endsWith("/processed-ice")) return { capabilities: { processedIce: true }, total: { "11": 50, "12": 5, "13": 0 }[routeParams.playerId!] };
      if (route.endsWith("/bases") && routeParams.playerId === "12") return { rows: [{ base_id: 7, piece_count: 800, placeable_count: 40 }, { base_id: 8, piece_count: 200, placeable_count: 10 }] };
      if (route.endsWith("/bases") && routeParams.playerId === "11") return { rows: [{ base_id: 9, piece_count: 150, placeable_count: 60 }] };
      if (route.endsWith("/bases")) return { rows: [] };
      if (route === "/api/bases/{baseId}/inventory") return { items: [{ templateId: "ProcessedIce", quantity: routeParams.baseId === "7" ? 900 : 0 }] };
      throw new Error(route);
    });
    const snapshot = await fetchHoldingsSnapshot(api as never, 1_000);
    expect(snapshot.ice).toEqual([
      { name: "Stilgar", carried: "5", stored: "900", total: "905" },
      { name: "Liet", carried: "50", stored: "0", total: "50" },
      { name: "Jamis", carried: "0", stored: "0", total: "0" },
    ]);
    expect(snapshot.builders).toEqual([
      { name: "Stilgar", pieces: 1000, placeables: 50, bases: 2 },
      { name: "Liet", pieces: 150, placeables: 60, bases: 1 },
    ]);
    expect(api.call).toHaveBeenCalledWith("GET", "/api/players/{playerId}/bases", { routeParams: { playerId: "12" }, query: { access: "owner" } });
    expect(snapshot).toMatchObject({ iceSupported: true, basesSupported: true, failed: 0 });
  });

  it("marks Processed Ice unsupported on a Console before 1.6.0 but still ranks builders", async () => {
    const api = console((route) => {
      if (route === "/api/players") return directory;
      if (route.endsWith("/processed-ice")) return { capabilities: { processedIce: false } };
      return { rows: [{ base_id: 1, piece_count: 3, placeable_count: 0 }] };
    });
    const snapshot = await fetchHoldingsSnapshot(api as never);
    expect(snapshot.iceSupported).toBe(false);
    expect(snapshot.builders).toHaveLength(3);
    expect(api.call).not.toHaveBeenCalledWith("GET", "/api/bases/{baseId}/inventory", expect.anything());
  });

  it("counts unreadable characters instead of guessing and shares one snapshot", async () => {
    const api = console((route, { routeParams = {} }) => {
      if (route === "/api/players") return directory;
      if (route.endsWith("/processed-ice")) return routeParams.playerId === "13" ? "oops" : { capabilities: { processedIce: true }, total: 1 };
      return { rows: [] };
    });
    const snapshot = await getHoldingsSnapshot(api as never, 1_000);
    expect(snapshot.failed).toBe(1);
    expect(snapshot.ice).toHaveLength(2);
    await getHoldingsSnapshot(api as never, 2_000);
    expect(api.call.mock.calls.filter(([, route]) => route === "/api/players")).toHaveLength(1);
  });

  it("formats and translates the rows", () => {
    const ice = formatIcePage([{ name: "Liet", carried: "1200", stored: "34000", total: "35200" }], 1, 10);
    expect(ice).toBe("🥇 Liet — **35,200** Processed Ice\n-# 1,200 carried · 34,000 in bases");
    expect(translate("de", ice)).toBe("🥇 Liet — **35,200** verarbeitetes Eis\n-# 1,200 mitgeführt · 34,000 in Basen");
    const builders = formatBuilderPage([{ name: "Stilgar", pieces: 1, placeables: 2, bases: 1 }], 1, 10);
    expect(builders).toBe("🥇 Stilgar — **1 piece**\n-# 1 base · 2 objects placed");
    expect(translate("fr", builders)).toBe("🥇 Stilgar — **1 élément**\n-# 1 base · 2 objets placés");
    expect(formatIcePage([], 1, 10)).toBe("No Processed Ice has been found on this server yet.");
    expect(formatBuilderPage([], 1, 10)).toBe("No player owns a base on this server yet.");
  });
});
