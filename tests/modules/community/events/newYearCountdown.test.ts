import { describe, expect, it } from "vitest";

import { countdownMessage } from "../../../../src/modules/community/events/newYearCountdown.js";

describe("New Year countdown (#240)", () => {
  it("counts down the last six days and greets on January 1", () => {
    expect(countdownMessage("2026-12-25")).toBeNull();
    expect(countdownMessage("2026-12-26")).toContain("6 days until 2027");
    expect(countdownMessage("2026-12-31")).toContain("1 day until 2027");
    expect(countdownMessage("2027-01-01")).toContain("Welcome to 2027");
    expect(countdownMessage("2027-01-02")).toBeNull();
  });
});
