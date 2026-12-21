import { describe, expect, it, vi } from "vitest";

import { CHANGELOG_PROJECTS } from "../../../src/modules/changelog/changelogProjects.js";
import { translatedReleaseView } from "../../../src/modules/changelog/releaseTranslation.js";

const [bot] = CHANGELOG_PROJECTS;
const english = [{ title: "Added", items: ["A new command."] }, { title: "Fixed", items: ["A fix."] }];
const url = "https://dashboard.example/changelog";

describe("translated release view", () => {
  it("shows the dashboard's translation with the English section icons", async () => {
    const release = { project: "bot", version: "2.0.15", language: "de", sections: [{ title: "Neu", items: ["Ein neuer Befehl."] }, { title: "Behoben", items: ["Eine Korrektur."] }], englishSections: english };
    const view = await translatedReleaseView({ project: bot!, release, language: "de", url });
    expect(view.source).toBe("dashboard");
    expect(view.parts).toEqual(["## Arrakis Control Bot v2.0.15\n\n### ✨ Neu\n- Ein neuer Befehl.\n\n### 🐛 Behoben\n- Eine Korrektur."]);
  });

  it("asks the fallback for releases without a translation, and says the AI wrote it", async () => {
    const release = { project: "bot", version: "2.0.1", language: "en", sections: english, englishSections: english };
    const fallback = { translateSections: vi.fn().mockResolvedValue([{ title: "Nuevo", items: ["Un comando nuevo."] }]) };
    const view = await translatedReleaseView({ project: bot!, release, language: "es", url, fallback });
    expect(fallback.translateSections).toHaveBeenCalledWith("es", english);
    expect(view.source).toBe("ai");
    expect(view.parts[0]).toContain("### ✨ Nuevo\n- Un comando nuevo.");
    expect(view.parts[0]).toContain("-# Traducido por el modelo de IA del bot");
  });

  it("shows English with a note when nothing can translate the release", async () => {
    const release = { project: "bot", version: "2.0.1", language: "en", sections: english, englishSections: english };
    const fallback = { translateSections: vi.fn().mockRejectedValue(new Error("busy")) };
    const view = await translatedReleaseView({ project: bot!, release, language: "fr", url, fallback });
    expect(view.source).toBe("english");
    expect(view.parts[0]).toContain("- A new command.");
    expect(view.parts[0]).toContain("-# Cette version n'est pas encore traduite dans votre langue");
  });

  it("splits long notes into replies that fit Discord and points to the dashboard past the last one", async () => {
    const long = [{ title: "Added", items: Array.from({ length: 400 }, (_, index) => `Item ${index} ${"text ".repeat(30)}`) }];
    const release = { project: "bot", version: "2.0.0", language: "de", sections: long, englishSections: long };
    const view = await translatedReleaseView({ project: bot!, release, language: "de", url });
    expect(view.parts).toHaveLength(8);
    for (const part of view.parts) expect(part.length).toBeLessThanOrEqual(4_000);
    expect(view.parts.at(-1)).toContain(url);
  });
});
