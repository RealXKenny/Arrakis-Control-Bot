import { describe, expect, it } from "vitest";

import { findHealthIssues, readHealthThresholds, scopeOfKey } from "../../../src/modules/server/health/healthChecks.js";

const config = readHealthThresholds({ HEALTH_ALERT_BOT_MEMORY_MB: "500" });
const issuesFor = (bot: { replyCount: number; replyP95Ms: number | null; rssMb: number }) => findHealthIssues({ status: "Overall: READY", bot }, config, 0).issues.map((issue) => issue.key);

describe("bot performance alerts (#232)", () => {
  it("flags slow replies only with enough commands, and memory over its limit", () => {
    expect(issuesFor({ replyCount: 50, replyP95Ms: 8_000, rssMb: 600 })).toEqual(["bot:replies", "bot:memory"]);
    expect(issuesFor({ replyCount: 3, replyP95Ms: 8_000, rssMb: 200 })).toEqual([]);
    expect(scopeOfKey("bot:replies")).toBe("bot");
  });
});
