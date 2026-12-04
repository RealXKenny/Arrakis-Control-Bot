import { describe, expect, it, vi } from "vitest";

vi.mock("@sapphire/framework", () => ({ container: { logger: { debug: vi.fn(), warn: vi.fn(), error: vi.fn() } } }));

import { formatActivity, formatProfile, formatVitals } from "../../../src/command-actions/players/directory/profile";
import { translate } from "../../../src/shared/i18n/botPhrases";

const player = { linked: true, pawnId: "11", controllerId: "99", characterName: "Paul", onlineStatus: "Online" };

describe("/profile character stats", () => {
  it("shows PvP record, dungeon runs and playtime for this character only", () => {
    const text = formatActivity(player, {
      combat: { supported: true, leaderboard: [{ controllerId: "5", kills: 50 }, { controllerId: "99", kills: 3, deaths: 2, kd: 1.5 }] },
      dungeons: { capabilities: { dungeons: true }, totalRuns: 7 },
      players: { rows: [{ actor_id: 12, total_playtime_seconds: 1 }, { actor_id: 11, total_playtime_seconds: 90_000 }] },
    });
    expect(text).toBe("PvP kills **3** · PvP deaths **2** · K/D ratio **1.50** · Dungeon runs **7** · Time played **1 d 1 h**");
  });

  it("says Unavailable when the Console reported none of it", () => {
    expect(formatActivity(player, {})).toBe("Unavailable");
  });

  it("adds sunstroke, cold and frostbite only when the save has them", () => {
    expect(formatVitals({ currentHealth: 1, maxHealth: 2, hydration: 3, maxHydration: 4, spiceAddictionLevel: 0, maxSpiceAddictionLevel: 100 })).not.toMatch(/Cold|Heat/);
    const text = formatVitals({ heatExhaustion: 80, maxHeatExhaustion: 100, sunstroke: true, coldLevel: 75, maxColdLevel: 100, frostbiteStageName: "Deep Cold" });
    expect(text).toContain("Heat exhaustion **80 / 100** · **Sunstroke** · Cold **75 / 100** · **Deep Cold**");
  });

  it("shows Processed Ice and translates the new lines", () => {
    const text = formatProfile(player, { "processed-ice": { capabilities: { processedIce: true }, total: 12 }, dungeons: { capabilities: { dungeons: true }, totalRuns: 2 } }, null);
    expect(text).toContain("Processed Ice: **12**");
    const german = translate("de", text);
    expect(german).toContain("Verarbeitetes Eis: **12**");
    expect(german).toContain("### Kampf & Aktivität");
    expect(german).toContain("Dungeon-Läufe **2**");
  });
});
