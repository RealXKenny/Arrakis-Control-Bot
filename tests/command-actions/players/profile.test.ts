import { describe, expect, it, vi } from "vitest";

vi.mock("@sapphire/framework", () => ({ container: { logger: { debug: vi.fn(), warn: vi.fn(), error: vi.fn() } } }));

import { formatActivity, formatCollection, formatProfile, formatSpecs, formatVitals } from "../../../src/command-actions/players/directory/profile.js";
import { translate } from "../../../src/shared/i18n/botPhrases.js";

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

  it("shows keystones per track, Frostbite stacks and the character's collection", () => {
    expect(formatVitals({ frostbiteStacks: 2 })).toContain("Frostbite stacks **2**");
    expect(formatVitals({ frostbiteStacks: null })).not.toContain("Frostbite stacks");
    const specs = formatSpecs({
      unspentPoints: 1,
      rows: [
        { track_type: "Combat", level: 3, keystones: [{ name: "Combat_A", owned: true }, { name: "Combat_B", owned: false }] },
        { track_type: "Sabotage", level: 0, keystone_count: 0, keystone_total: 4 },
      ],
    });
    expect(specs).toContain("Combat: level **3**, keystones **1/2**");
    expect(specs).toContain("Sabotage: level **0**, keystones **0/4**");
    const collection = formatCollection({
      "research-items": { rows: [{ unlocked: true }, { unlocked: false }] },
      customizations: { libraryAvailable: true, rows: [{ status: "Unlocked" }, { status: "Available" }, { status: "Pending" }] },
      vehicles: {
        rows: [
          { lifecycle_state: "VehicleBackup", relationship: "Owner" },
          { lifecycle_state: "Travel", relationship: "Owner" },
          { lifecycle_state: "VehicleRecovery", relationship: "Co-Owner" },
        ],
      },
    });
    expect(collection).toBe("Research **1 / 2** · Customizations unlocked **1 / 3** · Stored vehicles **1**");
    expect(translate("de", collection)).toBe("Forschung **1 / 2** · Freigeschaltete Anpassungen **1 / 3** · Eingelagerte Fahrzeuge **1**");
    expect(translate("de", "Combat: level **3**, keystones **1/2**")).toBe("Combat: Stufe **3**, Schlusssteine **1/2**");
  });
});
