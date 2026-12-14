import { describe, expect, it } from "vitest";

import { legalLinks, legalLinksLine } from "../../../../src/modules/community/legal/legalLinks.js";

describe("legal links", () => {
  it("points at the dashboard's public terms and privacy pages", () => {
    expect(legalLinks("https://dash.example.com")).toEqual({ terms: "https://dash.example.com/terms", privacy: "https://dash.example.com/privacy-policy" });
    expect(legalLinks(" https://dash.example.com/some/path/ ")).toEqual({ terms: "https://dash.example.com/terms", privacy: "https://dash.example.com/privacy-policy" });
  });

  it("leaves the links out without a safe HTTPS dashboard", () => {
    for (const value of [undefined, "", "   ", "not a url", "http://dash.example.com", "https://user:pass@dash.example.com"]) expect(legalLinks(value), String(value)).toBeNull();
  });

  it("writes one line with both links, previews suppressed", () => {
    expect(legalLinksLine(legalLinks("https://dash.example.com")!)).toBe("[Terms of Service](<https://dash.example.com/terms>) • [Privacy Policy](<https://dash.example.com/privacy-policy>)");
  });
});
