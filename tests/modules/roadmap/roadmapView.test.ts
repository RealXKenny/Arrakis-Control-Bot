import { describe, expect, it } from "vitest";

import type { RoadmapEntry } from "../../../src/infrastructure/http/dashboard/DashboardRoadmapClient.js";
import { buildRoadmapView } from "../../../src/modules/roadmap/roadmapView.js";
import { countComponents, countDisplayableText, DISCORD_LIMITS } from "../../../src/shared/discord/discordLimits.js";

const entry = (number: number, status: RoadmapEntry["status"], title = `Entry ${number}`, updatedAt = `2026-11-${String(number % 28 + 1).padStart(2, "0")}T00:00:00Z`): RoadmapEntry =>
  ({ title, summary: "", status, category: "dashboard", number, url: `https://github.com/RealXKenny/Arrakis-Control-Dashboard/issues/${number}`, targetVersion: number === 1 ? "2.0.10" : null, updatedAt });
const json = (view: ReturnType<typeof buildRoadmapView>) => JSON.stringify(view.toJSON());

describe("/roadmap", () => {
  it("groups upcoming work by stage and leaves released entries out by default", () => {
    const view = json(buildRoadmapView({ entries: [entry(1, "in-progress"), entry(2, "planned"), entry(3, "released"), entry(4, "testing")], origin: "https://d.example" }));
    expect(view.indexOf("In development (1)")).toBeLessThan(view.indexOf("Testing (1)"));
    expect(view.indexOf("Testing (1)")).toBeLessThan(view.indexOf("Planned (1)"));
    expect(view).toContain("[Entry 1](https://github.com/RealXKenny/Arrakis-Control-Dashboard/issues/1) · Dashboard · v2.0.10");
    expect(view).not.toContain("Entry 3");
    expect(view).toContain("https://d.example/roadmap");
  });
  it("lists an entry from the roadmap file without a link", () => {
    const view = json(buildRoadmapView({ entries: [{ ...entry(5, "planned"), url: "" }], origin: "https://d.example" }));
    expect(view).toContain("- Entry 5 · Dashboard");
    expect(view).not.toContain("]()");
  });
  it("shows one stage on request, with a friendly empty state", () => {
    expect(json(buildRoadmapView({ entries: [entry(3, "released")], status: "released", origin: "https://d.example" }))).toContain("Entry 3");
    expect(json(buildRoadmapView({ entries: [], status: "testing", origin: "https://d.example" }))).toContain("Nothing is testing right now.");
    expect(json(buildRoadmapView({ entries: [], origin: "https://d.example" }))).toContain("Nothing is planned or in progress right now.");
  });
  it("strips markdown and mentions from issue titles and stays within Discord limits", () => {
    const entries = Array.from({ length: 60 }, (_, index) => entry(index + 1, "planned", `[x](https://evil.example) @everyone ${"long ".repeat(40)}`));
    const view = buildRoadmapView({ entries, origin: "https://d.example", stale: true }).toJSON();
    const text = JSON.stringify(view);
    expect(text).not.toContain("evil.example)");
    expect(text).not.toContain("@everyone");
    expect(text).toContain("and 52 more on the dashboard");
    expect(text).toContain("may be out of date");
    expect(countDisplayableText(view)).toBeLessThanOrEqual(DISCORD_LIMITS.componentDisplayableText);
    expect(countComponents(view)).toBeLessThanOrEqual(DISCORD_LIMITS.componentCount);
  });
});
