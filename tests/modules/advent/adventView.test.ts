import { describe, expect, it } from "vitest";

import { buildAdventView } from "../../../src/modules/advent/adventView.js";
import { translate } from "../../../src/shared/i18n/botPhrases.js";

const snapshot = {
  phase: "open" as const, enabled: true, opened: 3, startsAt: 1_796_101_200_000, nextDay: 4, nextOpensAt: 1_796_360_400_000,
  gifts: [{ day: 1, name: "Cup of Water", quantity: 10 }, { day: 2, name: "Sapho Juice", quantity: 5 }, { day: 3, name: "Healkit Mk2", quantity: 5 }],
  fetchedAt: 0, stale: false,
};
const text = (view: ReturnType<typeof buildAdventView>) => JSON.stringify(view.toJSON());

describe("/advent view", () => {
  it("shows today's door, the next opening and the doors still open, with a link to claim", () => {
    const json = text(buildAdventView(snapshot, "https://dashboard.example"));
    expect(json).toContain("Door 3 is open: Healkit Mk2 × 5");
    expect(json).toContain("Next door opens <t:1796360400:R>.");
    expect(json).toContain("- Door 1: Cup of Water × 10");
    expect(json).toContain("https://dashboard.example/advent");
  });

  it("says when the calendar starts, has ended or is turned off", () => {
    expect(text(buildAdventView({ ...snapshot, phase: "upcoming", gifts: [] }, "https://d.example"))).toContain("The first door opens <t:1796101200:F>.");
    expect(text(buildAdventView({ ...snapshot, phase: "ended" }, "https://d.example"))).toContain("This year's calendar has ended.");
    expect(text(buildAdventView({ ...snapshot, enabled: false }, "https://d.example"))).toContain("turned off");
  });

  it("answers in the member's language", () => {
    expect(translate("de", "Door 3 is open: Healkit Mk2 × 5")).toBe("Türchen 3 ist offen: Healkit Mk2 × 5");
    expect(translate("ja", "Next door opens <t:1796360400:R>.")).toBe("次の扉は <t:1796360400:R> に開きます。");
    expect(translate("fr", "Open the advent calendar")).toBe("Ouvrir le calendrier de l'Avent");
  });
});
