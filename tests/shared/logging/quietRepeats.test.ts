import { describe, expect, it } from "vitest";

import { quietRepeats } from "../../../src/shared/logging/quietRepeats.js";

describe("quietRepeats", () => {
  it("lets a line through once per quiet period and keys apart", () => {
    let time = 0;
    const print = quietRepeats(1_000, () => time);
    expect([print("a"), print("a"), print("b")]).toEqual([true, false, true]);
    time = 1_000;
    expect(print("a")).toBe(true);
  });
});
