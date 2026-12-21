import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

import {
  attachRequestId,
  createDashboardRequestId,
  dashboardRequest,
  REQUEST_ID_HEADER,
  REQUEST_ID_PATTERN,
  requestIdOf,
} from "../../../../src/infrastructure/http/dashboard/dashboardRequest.js";
import { DashboardBankClient } from "../../../../src/infrastructure/http/dashboard/DashboardBankClient.js";
import { DashboardControlClient, ControlUnsupportedError } from "../../../../src/infrastructure/http/dashboard/DashboardControlClient.js";

const ORIGIN = "https://dashboard.example.com";
const BOT_ID = /^bot-[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

function recording(answer: () => Promise<Response>) {
  const calls: Array<{ url: string; init: RequestInit }> = [];
  const fetcher = ((input: string | URL, init: RequestInit = {}) => {
    calls.push({ url: String(input), init });
    return answer();
  }) as typeof fetch;
  return { fetcher, calls };
}

const header = (init: RequestInit): string | undefined => (init.headers as Record<string, string> | undefined)?.[REQUEST_ID_HEADER];

describe("dashboard request ids", () => {
  it("creates bot-prefixed ids the dashboard accepts as they are", () => {
    const first = createDashboardRequestId();
    expect(first).toMatch(BOT_ID);
    expect(first).toMatch(REQUEST_ID_PATTERN);
    expect(createDashboardRequestId()).not.toBe(first);
  });

  it("sends a fresh X-Request-ID next to the caller's headers and hands the id to the reader", async () => {
    const { fetcher, calls } = recording(() => Promise.resolve(new Response("{}")));
    const seen: string[] = [];
    for (let index = 0; index < 2; index += 1) {
      await dashboardRequest(fetcher, `${ORIGIN}/api/v1/bot/x`, { headers: { Authorization: "Bearer token", Accept: "application/json" } }, (_response, requestId) => {
        seen.push(requestId);
        return Promise.resolve();
      });
    }
    expect(calls.map((call) => header(call.init))).toEqual(seen);
    expect(seen[0]).not.toBe(seen[1]);
    expect(calls[0]!.init.headers).toMatchObject({ Authorization: "Bearer token", Accept: "application/json" });
  });

  it("tags what the reader throws with the id it sent, keeping the error's class", async () => {
    const { fetcher, calls } = recording(() => Promise.resolve(new Response("", { status: 404 })));
    const error = await new DashboardControlClient(ORIGIN, "token", fetcher).exchange({ version: "1.0.0", appliedRevision: 0, modules: [] }).catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(ControlUnsupportedError);
    expect(requestIdOf(error)).toBe(header(calls[0]!.init));
  });

  it("tags network failures and timeouts too", async () => {
    const { fetcher, calls } = recording(() => Promise.reject(Object.assign(new Error("The operation was aborted due to timeout"), { name: "TimeoutError" })));
    const error = await new DashboardBankClient(ORIGIN, "token", fetcher)
      .view({ userId: "100000000000000001", guildId: "100000000000000002", username: "member", roleIds: [] })
      .catch((caught: unknown) => caught);
    expect((error as Error).name).toBe("TimeoutError");
    expect(requestIdOf(error)).toMatch(BOT_ID);
    expect(requestIdOf(error)).toBe(header(calls[0]!.init));
  });

  it("finds the id on a wrapping error's cause, keeps the first id and ignores anything malformed", () => {
    const inner = attachRequestId(new Error("inner"), "bot-inner");
    expect(requestIdOf(new Error("outer", { cause: inner }))).toBe("bot-inner");
    expect(requestIdOf(attachRequestId(inner, "bot-outer"))).toBe("bot-inner");
    expect(requestIdOf(Object.assign(new Error("x"), { requestId: "bad id\nforged" }))).toBeUndefined();
    expect(requestIdOf("bot-123")).toBeUndefined();
    expect(attachRequestId("not an error", "bot-1")).toBe("not an error");
    expect(requestIdOf(attachRequestId(Object.freeze(new Error("frozen")), "bot-1"))).toBeUndefined();
  });

  it("is the only way the dashboard clients call the dashboard", () => {
    const dir = join(process.cwd(), "src/infrastructure/http/dashboard");
    for (const file of readdirSync(dir).filter((name) => /^Dashboard.*Client\.ts$/.test(name))) {
      const source = readFileSync(join(dir, file), "utf8");
      expect(source, file).not.toMatch(/await (?:this\.fetcher|fetch)\(/);
      // The bank and trade clients share `postBankRequest` (DashboardBankClient.ts), which itself calls dashboardRequest.
      expect(source, file).toMatch(/(?:dashboardRequest|postBankRequest)\((?:this\.fetcher|fetcher|fetch), /);
    }
  });
});
