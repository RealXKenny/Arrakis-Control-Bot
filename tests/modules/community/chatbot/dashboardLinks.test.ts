import { describe, expect, it } from "vitest";

import { dashboardLink } from "../../../../src/modules/community/chatbot/dashboardLinks.js";

describe("chatbot dashboard links (#231)", () => {
  it("links the page that covers the question, without an embed", () => {
    expect(dashboardLink("how do sell prices work?", "https://dune.example/")).toBe("-# More on the dashboard: [Market](<https://dune.example/market>)");
    expect(dashboardLink("where is the market planner?", "https://dune.example")).toContain("/market/planner");
  });

  it("stays quiet without a matching page or a dashboard", () => {
    expect(dashboardLink("how are you?", "https://dune.example")).toBeNull();
    expect(dashboardLink("what is the bank?", undefined)).toBeNull();
    expect(dashboardLink("what is the bank?", "not a url")).toBeNull();
  });
});
