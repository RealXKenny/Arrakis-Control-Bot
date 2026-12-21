import { afterEach, describe, expect, it, vi } from "vitest";
import { DashboardChangelogClient } from "../../../../src/infrastructure/http/dashboard/DashboardChangelogClient.js";

const payload = { schemaVersion: 1, generatedAt: "2026-11-16T00:00:00Z", releases: [
  { project: "bot", id: "bot:1.2.3", version: "1.2.3", title: "Bot release", date: null, sections: [{ title: "Fixed", items: ["A fix"] }] },
] };
afterEach(() => vi.unstubAllGlobals());

describe("dashboard changelog client", () => {
  it("requires an HTTPS origin without credentials", () => {
    for (const url of ["http://example.test", "https://user:pass@example.test", "https://example.test/path"]) {
      expect(() => new DashboardChangelogClient(url)).toThrow();
    }
  });

  it("reads one release in a member's language, falling back to English per release", async () => {
    const translated = { schemaVersion: 1, generatedAt: "2026-11-16T00:00:00Z", releases: [
      { project: "bot", id: "bot:1.2.4", version: "1.2.4", title: "Bot release", date: null, sections: [{ title: "Fixed", items: ["A fix"] }], language: "de", translatedSections: [{ title: "Behoben", items: ["Eine Korrektur"] }] },
      { project: "bot", id: "bot:1.2.3", version: "1.2.3", title: "Bot release", date: null, sections: [{ title: "Fixed", items: ["Old fix"] }], language: "en" },
    ] };
    const fetchMock = vi.fn().mockImplementation(() => Promise.resolve(new Response(JSON.stringify(translated))));
    vi.stubGlobal("fetch", fetchMock);
    const client = new DashboardChangelogClient("https://example.test");
    expect(await client.getTranslatedRelease("bot", "1.2.4", "de")).toEqual({
      project: "bot", version: "1.2.4", language: "de",
      sections: [{ title: "Behoben", items: ["Eine Korrektur"] }], englishSections: [{ title: "Fixed", items: ["A fix"] }],
    });
    expect(await client.getTranslatedRelease("bot", "1.2.3", "de")).toMatchObject({ language: "en", sections: [{ title: "Fixed", items: ["Old fix"] }] });
    expect(await client.getTranslatedRelease("bot", "9.9.9", "de")).toBeNull();
    expect(fetchMock).toHaveBeenCalledOnce();
    expect(String(fetchMock.mock.calls[0]![0])).toBe("https://example.test/api/v2/changelog?project=bot&lang=de");
    expect(await client.getTranslatedRelease("bot", "1.2.3", "../x")).toBeNull();
  });

  it("asks again after a failed translated read", async () => {
    const fetchMock = vi.fn().mockResolvedValueOnce(new Response("nope", { status: 500 })).mockImplementation(() => Promise.resolve(new Response(JSON.stringify(payload))));
    vi.stubGlobal("fetch", fetchMock);
    const client = new DashboardChangelogClient("https://example.test");
    await expect(client.getTranslatedRelease("bot", "1.2.3", "fr")).rejects.toThrow();
    expect(await client.getTranslatedRelease("bot", "1.2.3", "fr")).toMatchObject({ language: "en" });
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("validates and caches results while sharing concurrent requests", async () => {
    const fetchMock = vi.fn().mockImplementation(() => Promise.resolve(new Response(JSON.stringify(payload))));
    vi.stubGlobal("fetch", fetchMock);
    const client = new DashboardChangelogClient("https://example.test");
    const [first, second] = await Promise.all([client.getReleases(), client.getReleases()]);
    expect(first.releases[0].id).toBe("bot:1.2.3");
    expect(second.stale).toBe(false);
    await client.getReleases();
    expect(fetchMock).toHaveBeenCalledOnce();
    await client.getReleases(true);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("marks last-known-good data stale on outage, then expires it", async () => {
    let now = 0;
    const fetchMock = vi.fn().mockResolvedValueOnce(new Response(JSON.stringify(payload))).mockRejectedValue(new Error("offline"));
    vi.stubGlobal("fetch", fetchMock);
    const client = new DashboardChangelogClient("https://example.test", () => now);
    await client.getReleases();
    now = 300_001;
    expect((await client.getReleases()).stale).toBe(true);
    now = 86_400_001;
    await expect(client.getReleases()).rejects.toThrow("temporarily unavailable");
  });

  it("rejects malformed and oversized data without caching it", async () => {
    let now = 0;
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(new Response(JSON.stringify({ ...payload, releases: [{ ...payload.releases[0], id: "bot:wrong" }] })))
      .mockResolvedValueOnce(new Response("x".repeat(1_000_001)));
    vi.stubGlobal("fetch", fetchMock);
    const client = new DashboardChangelogClient("https://example.test", () => now);
    await expect(client.getReleases()).rejects.toThrow("temporarily unavailable");
    await expect(client.getReleases()).rejects.toThrow("temporarily unavailable");
    expect(fetchMock).toHaveBeenCalledOnce();
    now = 30_001;
    await expect(client.getReleases()).rejects.toThrow("temporarily unavailable");
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("accepts new product keys but rejects malformed ones", async () => {
    const future = { ...payload.releases[0], project: "launcher", id: "launcher:1.2.3" };
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(new Response(JSON.stringify({ ...payload, releases: [future] })))
      .mockResolvedValueOnce(new Response(JSON.stringify({ ...payload, releases: [{ ...future, project: "Launcher!", id: "Launcher!:1.2.3" }] })));
    vi.stubGlobal("fetch", fetchMock);
    let now = 0;
    const client = new DashboardChangelogClient("https://example.test", () => now);
    expect((await client.getReleases()).releases[0].project).toBe("launcher");
    now = 300_001;
    expect((await client.getReleases(true)).stale).toBe(true);
  });
});
