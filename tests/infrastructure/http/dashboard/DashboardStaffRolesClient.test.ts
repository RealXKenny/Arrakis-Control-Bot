import { describe, expect, it, vi } from "vitest";

import { DashboardStaffRolesClient, parseStaffRoles, StaffRolesUnsupportedError } from "../../../../src/infrastructure/http/dashboard/DashboardStaffRolesClient.js";

const body = { ok: true, apiVersion: "1", tiers: { owner: ["200000000000000001"], administrator: ["200000000000000002", "not-a-role"], moderator: [] } };
const ok = (value: unknown) => new Response(JSON.stringify(value), { status: 200, headers: { "content-type": "application/json" } });

describe("dashboard staff roles client", () => {
  it("parses the tiers and drops anything that is not a role ID", () => {
    expect(parseStaffRoles(body)).toEqual({ owner: ["200000000000000001"], administrator: ["200000000000000002"], moderator: [] });
    expect(() => parseStaffRoles({ ...body, apiVersion: "2" })).toThrow();
    expect(() => parseStaffRoles({ ...body, tiers: { owner: [], administrator: [] } })).toThrow();
  });

  it("sends the token to the staff roles route", async () => {
    const fetcher = vi.fn().mockResolvedValue(ok(body));
    const client = new DashboardStaffRolesClient("https://dashboard.example.com", "token", fetcher as unknown as typeof fetch);
    await client.getStaffRoles();
    expect(String(fetcher.mock.calls[0]![0])).toBe("https://dashboard.example.com/api/v1/bot/staff-roles");
    expect((fetcher.mock.calls[0]![1] as RequestInit).headers).toMatchObject({ Authorization: "Bearer token" });
  });

  it("names an older dashboard and refuses other failures", async () => {
    const old = new DashboardStaffRolesClient("https://dashboard.example.com", "token", vi.fn().mockResolvedValue(new Response("", { status: 404 })) as unknown as typeof fetch);
    await expect(old.getStaffRoles()).rejects.toBeInstanceOf(StaffRolesUnsupportedError);
    const down = new DashboardStaffRolesClient("https://dashboard.example.com", "token", vi.fn().mockResolvedValue(new Response("", { status: 503 })) as unknown as typeof fetch);
    await expect(down.getStaffRoles()).rejects.toThrow("HTTP 503");
  });

  it("refuses a dashboard URL that is not a plain HTTPS origin", () => {
    expect(() => new DashboardStaffRolesClient("http://dashboard.example.com", "token")).toThrow();
    expect(() => new DashboardStaffRolesClient("https://dashboard.example.com/api", "token")).toThrow();
  });
});
