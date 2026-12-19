import { describe, expect, it } from "vitest";

import { DEFAULT_STEPS, loadWarningConfig, parseWarningSteps } from "../../../../src/infrastructure/config/warnings.js";
import { describeMinutes, nextStep, reachedStep } from "../../../../src/modules/moderation/warnings/warningPolicy.js";

const steps = parseWarningSteps(DEFAULT_STEPS);

describe("warning settings", () => {
  it("defaults to 30 days and three steps: an hour, a day and a week", () => {
    expect(loadWarningConfig({})).toEqual({ windowDays: 30, steps: [{ points: 3, minutes: 60 }, { points: 5, minutes: 1_440 }, { points: 8, minutes: 10_080 }] });
  });

  it("sorts steps, turns them off and refuses bad values", () => {
    expect(parseWarningSteps("6:120, 2:10")).toEqual([{ points: 2, minutes: 10 }, { points: 6, minutes: 120 }]);
    expect(loadWarningConfig({ WARN_TIMEOUT_STEPS: "off" }).steps).toEqual([]);
    expect(() => parseWarningSteps("3=60")).toThrow("points:minutes");
    expect(() => parseWarningSteps("3:60,3:120")).toThrow("twice");
    expect(() => parseWarningSteps("3:40321")).toThrow("28 days");
    expect(() => parseWarningSteps("0:60")).toThrow("points");
    expect(() => loadWarningConfig({ WARN_WINDOW_DAYS: "0" })).toThrow("WARN_WINDOW_DAYS");
    expect(() => loadWarningConfig({ WARN_WINDOW_DAYS: "1.5" })).toThrow("WARN_WINDOW_DAYS");
  });
});

describe("warning steps", () => {
  it("applies the highest step a warning crosses, once", () => {
    expect(reachedStep(0, 2, steps)).toBeNull();
    expect(reachedStep(2, 3, steps)).toEqual({ points: 3, minutes: 60 });
    // A big warning that jumps two steps applies the longer one.
    expect(reachedStep(2, 6, steps)).toEqual({ points: 5, minutes: 1_440 });
    // Already past the 3-point step: one more point reaches nothing new.
    expect(reachedStep(3, 4, steps)).toBeNull();
    expect(reachedStep(9, 10, steps)).toBeNull();
    expect(reachedStep(0, 5, [])).toBeNull();
  });

  it("names the next step and writes lengths in words", () => {
    expect(nextStep(0, steps)).toEqual({ points: 3, minutes: 60 });
    expect(nextStep(5, steps)).toEqual({ points: 8, minutes: 10_080 });
    expect(nextStep(8, steps)).toBeNull();
    expect(describeMinutes(1)).toBe("1 minute");
    expect(describeMinutes(45)).toBe("45 minutes");
    expect(describeMinutes(60)).toBe("1 hour");
    expect(describeMinutes(1_440)).toBe("1 day");
    expect(describeMinutes(1_830)).toBe("1 day, 6 hours and 30 minutes");
    expect(describeMinutes(10_080)).toBe("7 days");
  });
});
