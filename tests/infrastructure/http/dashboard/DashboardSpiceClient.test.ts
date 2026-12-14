import { describe, expect, it } from "vitest";
import { DashboardSpiceClient, parseSpiceReading } from "../../../../src/infrastructure/http/dashboard/DashboardSpiceClient.js";

describe("dashboard spice feed", () => {
  it("drops malformed fields and unknown values instead of the whole reading", () => {
    const reading = parseSpiceReading({
      ok: true,
      apiVersion: "1",
      observedAt: "2026-12-08T19:59:30.000Z",
      spice: { fields: [{ id: "1", sector: "D5", size: "large" }, { id: "<b>", sector: "D5", size: "large" }, { id: "2", sector: "Z9", size: "giant" }, "x"] },
    });
    expect(reading.fields).toEqual([{ id: "1", sector: "D5", size: "large" }, { id: "2", sector: null, size: null }]);
  });

  it("refuses other API versions and bad shapes", () => {
    expect(() => parseSpiceReading({ ok: true, apiVersion: "2", spice: null })).toThrow("Invalid dashboard spice response");
    expect(() => parseSpiceReading({ ok: true, apiVersion: "1", spice: { fields: "no" } })).toThrow("Invalid dashboard spice fields");
  });

  it("needs an HTTPS origin and reports an older dashboard's 404", async () => {
    expect(() => new DashboardSpiceClient("http://dashboard.example.com", "token")).toThrow("HTTPS");
    const fetcher = (() => Promise.resolve(new Response("{}", { status: 404 }))) as typeof fetch;
    await expect(new DashboardSpiceClient("https://dashboard.example.com", "token", Date.now, fetcher).getSpice()).rejects.toThrow("HTTP 404");
  });
});
