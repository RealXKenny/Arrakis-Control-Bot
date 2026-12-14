import { describe, expect, it, vi } from "vitest";
import { DashboardBasesClient, parseMemberBases, type MemberBase } from "../../../../src/infrastructure/http/dashboard/DashboardBasesClient.js";
import { baseCardBody, baseNeedsCare } from "../../../../src/modules/players/bases/baseCard.js";
import { translate } from "../../../../src/shared/i18n/botPhrases.js";

const origin = "https://dash.example";
const NOW = Date.parse("2026-12-08T12:00:00Z");
const base = (patch: Partial<MemberBase> = {}): MemberBase => ({
  name: "Home",
  owned: true,
  waterPercent: 60,
  waterEmptyAt: NOW + 30 * 3_600_000,
  waterAlertAt: null,
  waterAlertPercent: 10,
  generatorRunsOutAt: NOW + 72 * 3_600_000,
  ...patch,
});
const reading = (bases: MemberBase[]) => ({ status: "ok" as const, observedAt: NOW - 5 * 60_000, limited: false, bases, url: `${origin}/upkeep` });

describe("dashboard bases feed", () => {
  it("parses readings and keeps links on the configured dashboard", () => {
    const parsed = parseMemberBases({
      ok: true,
      apiVersion: "1",
      status: "ok",
      observedAt: "2026-12-08T11:55:00.000Z",
      limited: false,
      url: "https://evil.example/upkeep",
      bases: [
        { name: "Home", owned: true, waterPercent: 40, waterEmptyAt: "2026-12-08T20:00:00.000Z", waterAlertAt: null, waterAlertPercent: 10, generatorRunsOutAt: null },
        { name: "", owned: true },
        { name: "Outpost", owned: false, waterPercent: 140 },
      ],
    }, origin);
    expect(parsed).toMatchObject({ status: "ok", url: `${origin}/upkeep` });
    const ok = parsed as Extract<typeof parsed, { status: "ok" }>;
    expect(ok.bases.map((entry) => entry.name)).toEqual(["Home", "Outpost"]);
    expect(ok.bases[0].waterEmptyAt).toBe(Date.parse("2026-12-08T20:00:00.000Z"));
    expect(ok.bases[1]).toMatchObject({ owned: false, waterPercent: null, waterAlertPercent: 10 });
    expect(parseMemberBases({ apiVersion: "1", status: "unlinked" }, origin)).toEqual({ status: "unlinked" });
    expect(() => parseMemberBases({ apiVersion: "2" }, origin)).toThrow();
  });

  it("asks only for the given member and reports a busy member as limited", async () => {
    const fetcher = vi.fn()
      .mockResolvedValueOnce(new Response(JSON.stringify({ ok: true, apiVersion: "1", status: "ok", observedAt: "2026-12-08T11:55:00.000Z", bases: [] })))
      .mockResolvedValueOnce(new Response("{}", { status: 429 }));
    const client = new DashboardBasesClient(origin, "token", fetcher as unknown as typeof fetch);
    const member = { userId: "123456789012345678", guildId: "223456789012345678", username: "kenny", roleIds: ["323456789012345678", "nope"] };
    await client.getBases(member);
    const url = new URL(String(fetcher.mock.calls[0][0]));
    expect(url.pathname).toBe("/api/v1/bot/bases");
    expect(Object.fromEntries(url.searchParams)).toEqual({ userId: member.userId, guildId: member.guildId, username: "kenny", roles: "323456789012345678" });
    expect(fetcher.mock.calls[0][1].headers).toMatchObject({ Authorization: "Bearer token" });
    await expect(client.getBases(member)).resolves.toEqual({ status: "limited" });
    await expect(client.getBases({ ...member, userId: "x" })).rejects.toThrow();
    expect(() => new DashboardBasesClient("http://dash.example", "token")).toThrow();
  });
});

describe("/base card", () => {
  it("shows water, time left and generator fuel, with bases needing care first", () => {
    const body = baseCardBody(reading([base(), base({ name: "Outpost *2*", owned: false, waterPercent: 5, waterEmptyAt: null, generatorRunsOutAt: NOW + 3_600_000 })]), NOW);
    expect(body.indexOf("Outpost")).toBeLessThan(body.indexOf("Home"));
    expect(body).toContain("⚠️ **Outpost \\*2\\***");
    expect(body).toContain("-# Shared with you");
    expect(body).toContain("💧 Water **5%**\n");
    expect(body).toContain(`💧 Water **60%**, runs dry <t:${(NOW + 30 * 3_600_000) / 1000}:R>`);
    expect(body).toContain(`⚡ Generator fuel runs out <t:${(NOW + 72 * 3_600_000) / 1000}:R>`);
    expect(body).toContain(`${origin}/upkeep`);
    expect(baseNeedsCare(base(), NOW)).toBe(false);
  });

  it("explains missing readings and other answers", () => {
    expect(baseCardBody(reading([base({ waterPercent: null, generatorRunsOutAt: null })]), NOW)).toContain("Water level not reported");
    expect(baseCardBody(reading([base({ generatorRunsOutAt: NOW - 1 })]), NOW)).toContain("Generator is out of fuel");
    expect(baseCardBody(reading([]), NOW)).toContain("no bases");
    expect(baseCardBody({ status: "unlinked" }, NOW)).toContain("Link your game character");
    expect(baseCardBody(reading(Array.from({ length: 12 }, (_, index) => base({ name: `B${index}` }))), NOW)).toContain("Showing the first 10 bases.");
  });

  it("has a translation for every line in German", () => {
    const body = baseCardBody(reading([base(), base({ name: "Outpost", owned: false, waterPercent: null, generatorRunsOutAt: null })]), NOW);
    const german = translate("de", body);
    expect(german).toContain("Wasser **60 %**, leer <t:");
    expect(german).toContain("Wasserstand nicht gemeldet");
    expect(german).toContain("Generatortreibstoff reicht bis <t:");
    expect(german).toContain("Mit dir geteilt");
    expect(german).toContain("Alarmgrenzen und Wasserverlauf");
    expect(translate("ja", "See your bases' water, generator fuel and how long they last.")).not.toContain("See your");
  });
});
