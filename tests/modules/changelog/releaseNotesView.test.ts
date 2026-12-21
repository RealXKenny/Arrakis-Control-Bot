import { describe, expect, it } from "vitest";

import { buildReleaseNotesView, releaseVersionChoices } from "../../../src/modules/changelog/releaseNotesView.js";
import { countComponents, countDisplayableText, DISCORD_LIMITS } from "../../../src/shared/discord/discordLimits.js";

const release = (project: string, version: string, items = ["A fix"], date: string | null = "2026-12-02") =>
  ({ project, id: `${project}:${version}`, version, title: `${project} ${version}`, date, sections: [{ title: "New Features", items }, { title: "Fixes", items: ["Fixed"] }] });
const releases = [release("bot", "2.0.9"), release("bot", "2.0.10"), release("bot", "2.0.2"), release("dashboard", "2.0.10", ["Dashboard only"])];
const text = (view: ReturnType<typeof buildReleaseNotesView>) => JSON.stringify(view?.toJSON());

describe("/changelog release notes", () => {
  it("shows the newest release of the chosen product by version, not by list order", () => {
    const view = buildReleaseNotesView({ releases, projectKey: "bot", origin: "https://dashboard.example" });
    expect(text(view)).toContain("## Arrakis Control Bot v2.0.10");
    expect(text(view)).toContain("Latest");
    expect(text(view)).toContain("### ✨ New Features\\n- A fix");
    expect(text(view)).toContain("https://dashboard.example/changelog?project=bot&show=all#v2.0.10");
    expect(text(view)).toContain("https://github.com/RealXKenny/Arrakis-Control-Bot/releases/tag/v2.0.10");
    expect(text(view)).not.toContain("Dashboard only");
  });
  it("finds a named version, with or without a leading v, and nothing for unknown ones", () => {
    expect(text(buildReleaseNotesView({ releases, projectKey: "bot", version: "v2.0.2", origin: "https://d.example" }))).toContain("Bot v2.0.2");
    expect(text(buildReleaseNotesView({ releases, projectKey: "bot", version: "2.0.2", origin: "https://d.example" }))).not.toContain("Latest");
    expect(buildReleaseNotesView({ releases, projectKey: "bot", version: "9.9.9", origin: "https://d.example" })).toBeNull();
    expect(buildReleaseNotesView({ releases, projectKey: "unknown", origin: "https://d.example" })).toBeNull();
    expect(buildReleaseNotesView({ releases: [], projectKey: "bot", origin: "https://d.example" })).toBeNull();
  });
  it("stays within Discord limits for very long notes and says it was shortened", () => {
    const long = [release("bot", "3.0.0", Array.from({ length: 200 }, (_, index) => `Change ${index} ${"x".repeat(150)}`))];
    const view = buildReleaseNotesView({ releases: long, projectKey: "bot", origin: "https://d.example", stale: true })!.toJSON();
    expect(countDisplayableText(view)).toBeLessThanOrEqual(DISCORD_LIMITS.componentDisplayableText);
    expect(countComponents(view)).toBeLessThanOrEqual(DISCORD_LIMITS.componentCount);
    expect(JSON.stringify(view)).toContain("Shortened for Discord");
    expect(JSON.stringify(view)).toContain("may be out of date");
  });
  it("suggests versions newest first, filtered by what was typed", () => {
    expect(releaseVersionChoices(releases, "bot", "").map((choice) => choice.value)).toEqual(["2.0.10", "2.0.9", "2.0.2"]);
    expect(releaseVersionChoices(releases, "bot", "v2.0.1").map((choice) => choice.value)).toEqual(["2.0.10"]);
    expect(releaseVersionChoices(releases, "dashboard", "")[0]).toEqual({ name: "v2.0.10 (2026-12-02)", value: "2.0.10" });
  });
});
