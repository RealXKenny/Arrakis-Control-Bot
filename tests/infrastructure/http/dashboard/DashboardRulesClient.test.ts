import { describe, expect, it } from "vitest";

import { DashboardRulesClient, RulesUnsupportedError, parseRules } from "../../../../src/infrastructure/http/dashboard/DashboardRulesClient.js";
import { botApiExample } from "../../../helpers/botApiContract.js";

const ORIGIN = "https://dashboard.example.com";
const ok = botApiExample("rules.json", "ok").response;
const reply = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

function sequence(...answers: Array<Response | Error>) {
  let index = 0;
  return (() => {
    const answer = answers[Math.min(index++, answers.length - 1)]!;
    return answer instanceof Error ? Promise.reject(answer) : Promise.resolve(answer);
  }) as unknown as typeof fetch;
}

describe("DashboardRulesClient", () => {
  it("refuses plain HTTP and credentials in the dashboard address", () => {
    expect(() => new DashboardRulesClient("http://dashboard.example.com", "token")).toThrow("HTTPS");
    expect(() => new DashboardRulesClient("https://user:pass@dashboard.example.com", "token")).toThrow("HTTPS");
  });

  it("rejects a rule book that breaks the dashboard's limits instead of posting it", () => {
    const book = ok.ruleBook as Record<string, unknown>;
    const tooLong = { ...ok, ruleBook: { ...book, sections: [{ title: "T", emoji: "x", summary: "", rules: ["x".repeat(801)] }] } };
    expect(() => parseRules(tooLong)).toThrow("Invalid dashboard rule book response");
    expect(() => parseRules({ ...ok, ruleBook: { ...book, sections: [] } })).toThrow("Invalid dashboard rule book response");
    expect(() => parseRules({ ...ok, apiVersion: "2" })).toThrow("Invalid dashboard rule book response");
    expect(() => parseRules({ ...ok, notice: { ...(ok.notice as object), revision: 0 } })).toThrow("Invalid dashboard rule book response");
  });

  it("keeps the last good reading through an outage, but never past a 404 from an older dashboard", async () => {
    const client = new DashboardRulesClient(ORIGIN, "token", sequence(reply(200, ok), reply(503, { error: "down" }), new Error("network")));
    const first = await client.getRules();
    expect(first.ruleBook?.revision).toBe(3);
    expect(await client.getRules()).toEqual(first);
    expect(await client.getRules()).toEqual(first);
    const older = new DashboardRulesClient(ORIGIN, "token", sequence(reply(200, ok), reply(404, { error: "Not found" })));
    await older.getRules();
    await expect(older.getRules()).rejects.toBeInstanceOf(RulesUnsupportedError);
  });

  it("fails without a good reading so the post is left as it is", async () => {
    await expect(new DashboardRulesClient(ORIGIN, "token", sequence(reply(500, {}))).getRules()).rejects.toThrow("HTTP 500");
  });
});
