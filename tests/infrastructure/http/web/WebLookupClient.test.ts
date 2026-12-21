import { describe, expect, it, vi } from "vitest";
import { WebLookupBusyError, WebLookupClient, firstParagraph, gameSearchPhrases, matchScore, researchQuery, steamText } from "../../../../src/infrastructure/http/web/WebLookupClient.js";

function json(value: unknown, url: string): Response {
  const response = new Response(JSON.stringify(value), { status: 200, headers: { "Content-Type": "application/json" } });
  Object.defineProperty(response, "url", { value: url });
  return response;
}

type Route = (url: URL) => unknown;

function fakeFetch(route: Route) {
  return vi.fn((input: string | URL | Request) => {
    const url = new URL(String(input));
    const value = route(url);
    if (value instanceof Response) return Promise.resolve(value);
    return Promise.resolve(value === undefined ? new Response("not found", { status: 404 }) : json(value, url.toString()));
  });
}

const WIKI = "https://wiki.example";

describe("WebLookupClient", () => {
  it("answers from the game wiki first, with a link", async () => {
    const fetcher = fakeFetch((url) => {
      if (url.origin !== WIKI) return undefined;
      if (url.searchParams.get("list") === "search") return { query: { search: [{ title: "Stillsuit" }] } };
      if (url.searchParams.get("action") === "parse") return { parse: { text: { "*": '<aside class="portable-infobox">Box</aside><p>Short.</p><p>A <b>stillsuit</b> is a body suit that recycles the wearer&#39;s water so they can survive the deep desert.[1]</p>' } } };
      return undefined;
    });
    const client = new WebLookupClient({ wikiUrl: WIKI, wikiName: "Dune Wiki", perMinute: 10, userAgent: "test", fetcher });
    const answer = await client.lookup("stillsuit");
    expect(answer).toEqual({
      title: "Stillsuit",
      summary: "A stillsuit is a body suit that recycles the wearer's water so they can survive the deep desert.",
      url: `${WIKI}/wiki/Stillsuit`,
      source: "Dune Wiki",
    });
    expect(fetcher.mock.calls.every(([input]) => new URL(String(input)).origin === WIKI)).toBe(true);
  });

  it("falls back to DuckDuckGo, then Wikipedia, and caches results", async () => {
    const fetcher = fakeFetch((url) => {
      if (url.origin === "https://api.duckduckgo.com") {
        expect(url.searchParams.get("kp")).toBe("1");
        return {};
      }
      if (url.origin === "https://en.wikipedia.org" && url.pathname === "/w/api.php") return { query: { search: [{ title: "Frank Herbert" }] } };
      if (url.pathname.startsWith("/api/rest_v1/page/summary/")) return { title: "Frank Herbert", extract: "Frank Herbert was an American science fiction author best known for Dune.", content_urls: { desktop: { page: "https://en.wikipedia.org/wiki/Frank_Herbert" } } };
      return undefined;
    });
    const client = new WebLookupClient({ perMinute: 10, userAgent: "test", fetcher });
    const answer = await client.lookup("frank herbert");
    expect(answer?.source).toBe("Wikipedia");
    expect(answer?.url).toBe("https://en.wikipedia.org/wiki/Frank_Herbert");
    const calls = fetcher.mock.calls.length;
    await client.lookup("Frank Herbert");
    expect(fetcher.mock.calls.length).toBe(calls);
  });

  it("refuses blocked topics, off-site redirects and too many lookups", async () => {
    const fetcher = fakeFetch((url) => json({ AbstractText: "Redirected text that is long enough to count." }, `https://evil.example${url.pathname}`));
    const client = new WebLookupClient({ perMinute: 2, userAgent: "test", fetcher, now: () => 0 });
    expect(await client.lookup("nsfw pictures")).toBeNull();
    expect(fetcher).not.toHaveBeenCalled();
    expect(await client.lookup("sandworm")).toBeNull();
    await client.lookup("spice");
    await expect(client.lookup("melange")).rejects.toBeInstanceOf(WebLookupBusyError);
  });

  it("only accepts https wiki URLs", () => {
    expect(() => WebLookupClient.parseWikiUrl("http://127.0.0.1")).toThrow();
    expect(() => WebLookupClient.parseWikiUrl("https://a:b@wiki.example")).toThrow();
    expect(WebLookupClient.parseWikiUrl("https://wiki.example/")).toBe("https://wiki.example");
  });

  it("only accepts pages that are about the subject", async () => {
    const fetcher = fakeFetch((url) => {
      if (url.origin === "https://api.duckduckgo.com") return { Heading: "YouTube", AbstractText: "YouTube is an American video-sharing platform owned by Google." };
      if (url.pathname === "/w/api.php") {
        return url.searchParams.get("srsearch") === "ishowspeed youtube"
          ? { query: { search: [{ title: "List of most-subscribed YouTube channels" }, { title: "YouTube" }] } }
          : { query: { search: [{ title: "IShowSpeed" }] } };
      }
      if (url.pathname === "/api/rest_v1/page/summary/IShowSpeed") return { title: "IShowSpeed", extract: "Darren Jason Watkins Jr., known online as IShowSpeed, is an American YouTuber and online streamer. He is known for his energetic livestreams. He was born in 2005." };
      return undefined;
    });
    const client = new WebLookupClient({ perMinute: 10, userAgent: "test", fetcher });
    const answer = await client.lookup("ishowspeed", "youtube");
    expect(answer?.title).toBe("IShowSpeed");
    expect(answer?.summary).toBe("Darren Jason Watkins Jr., known online as IShowSpeed, is an American YouTuber and online streamer. He is known for his energetic livestreams.");
  });

  it("scores how well a title covers the subject and reads the first paragraph", () => {
    expect(matchScore("paul atreides", "Paul Atreides")).toBe(1);
    expect(matchScore("ishowspeed", "List of most-subscribed YouTube channels")).toBe(0);
    expect(matchScore("ishowspeed", "YouTube")).toBe(0);
    expect(matchScore("i show speed", "IShowSpeed")).toBe(1);
    expect(matchScore("ksi", "KSI")).toBe(1);
    expect(matchScore("coriolis storm", "Coriolis Storm (Dune)")).toBe(1);
    expect(matchScore("spice", "Spice melange")).toBe(1);
    expect(firstParagraph("<table><p>in a table, ignore this paragraph please, it is long enough</p></table><p>Hi</p>")).toBeNull();
  });

  it("decodes HTML entities before removing encoded tags and script blocks", () => {
    expect(firstParagraph("<p>&lt;script&gt;do not include this script content&lt;/script&gt;</p><p>A <b title=\"greater > than\">stillsuit</b> recycles water from the wearer's body and keeps a person alive in the deep desert for a long time.</p>"))
      .toBe("A stillsuit recycles water from the wearer's body and keeps a person alive in the deep desert for a long time.");
  });
});

describe("WebLookupClient research", () => {
  it("cuts a question down to what a search needs", () => {
    expect(researchQuery("When does new dune movie come out")).toBe("new dune movie");
    expect(researchQuery("<@123456789012345678> what's the capital of France?")).toBe("capital France");
  });

  it("reads the lore wiki hits and several Wikipedia openings, wiki first", async () => {
    const fetcher = fakeFetch((url) => {
      if (url.origin === "https://en.wikipedia.org" && url.searchParams.get("generator") === "search") {
        expect(url.searchParams.get("gsrsearch")).toBe("new dune movie");
        return { query: { pages: [
          { title: "Dune (2021 film)", index: 2, extract: "Dune is a 2021 American epic science fiction film directed by Denis Villeneuve.", fullurl: "https://en.wikipedia.org/wiki/Dune_(2021_film)" },
          { title: "Dune: Part Three", index: 1, extract: "Dune: Part Three is an upcoming film. It is scheduled to be released on December 18, 2026.", fullurl: "https://en.wikipedia.org/wiki/Dune:_Part_Three" },
          { title: "Dune", index: 3, extract: "Dune may refer to:" },
        ] } };
      }
      if (url.origin === WIKI) return { query: { search: [{ title: "Sandworm", snippet: "The <span class=\"searchmatch\">sandworm</span> is a giant creature of Arrakis &amp; more." }] } };
      return undefined;
    });
    const client = new WebLookupClient({ wikiUrl: WIKI, wikiName: "Dune Wiki", perMinute: 10, userAgent: "test", fetcher });
    const found = await client.research("When does new dune movie come out?");
    expect(found.map((entry) => entry.title)).toEqual(["Sandworm", "Dune: Part Three", "Dune (2021 film)"]);
    expect(found[0]).toMatchObject({ summary: "The sandworm is a giant creature of Arrakis & more.", source: "Dune Wiki", url: `${WIKI}/wiki/Sandworm` });
    const calls = fetcher.mock.calls.length;
    await client.research("when does new dune movie come out");
    expect(fetcher.mock.calls.length).toBe(calls);
  });

  it("puts the Dune: Awakening wiki first and keeps only one Wikipedia page when it has the answer", async () => {
    const GAME = "https://game.example";
    const fetcher = fakeFetch((url) => {
      if (url.origin === GAME && url.searchParams.get("generator") === "search") {
        expect(url.searchParams.get("gsrsearch")).toBe("scout ornithopter");
        return { query: { pages: [{ title: "Scout Ornithopter", index: 1, extract: "\"Scout Ornithopters excel at scouting.\"\nThe Scout Ornithopter is an aerial vehicle known for its unmatched speed and agility." }] } };
      }
      if (url.origin === "https://en.wikipedia.org") return { query: { pages: [
        { title: "Ornithopter", index: 1, extract: "An ornithopter is an aircraft that flies by flapping its wings." },
        { title: "Speeder bike", index: 2, extract: "A speeder bike is a fictional vehicle in Star Wars." },
      ] } };
      return undefined;
    });
    const client = new WebLookupClient({ gameWikiUrl: GAME, perMinute: 10, userAgent: "test", fetcher });
    const found = await client.research("what is a scout ornithopter?");
    expect(found.map((entry) => entry.title)).toEqual(["Scout Ornithopter", "Ornithopter"]);
    expect(found[0]).toEqual({ title: "Scout Ornithopter", summary: "The Scout Ornithopter is an aerial vehicle known for its unmatched speed and agility.", url: `${GAME}/Scout_Ornithopter`, source: "Dune: Awakening Wiki" });
  });

  it("looks a subject up on the Dune: Awakening wiki before the lore wiki", async () => {
    const GAME = "https://game.example";
    const fetcher = fakeFetch((url) => {
      if (url.origin !== GAME) return undefined;
      if (url.searchParams.get("list") === "search") return { query: { search: [{ title: "Sandbike" }] } };
      if (url.searchParams.get("prop") === "extracts") return { query: { pages: [{ title: "Sandbike", extract: "The Sandbike is a speedy ground vehicle, and the first vehicle players get access to." }] } };
      return undefined;
    });
    const client = new WebLookupClient({ gameWikiUrl: GAME, wikiUrl: WIKI, perMinute: 10, userAgent: "test", fetcher });
    expect(await client.lookup("sandbike")).toMatchObject({ title: "Sandbike", source: "Dune: Awakening Wiki", summary: "The Sandbike is a speedy ground vehicle, and the first vehicle players get access to." });
    expect(fetcher.mock.calls.every(([request]) => new URL(String(request)).origin === GAME)).toBe(true);
  });
});

describe("WebLookupClient game questions", () => {
  const GAME = "https://game.example";

  it("tries shorter searches on the game wiki when the whole question finds nothing", async () => {
    expect(gameSearchPhrases("Chapter 2 Dune: Awakening released")).toEqual(["Chapter 2 Dune: Awakening released", "Chapter 2"]);
    expect(gameSearchPhrases("best spice farming spots hagga basin")).toEqual(["best spice farming spots hagga basin", "best spice"]);
    const searched: string[] = [];
    const fetcher = fakeFetch((url) => {
      if (url.origin !== GAME || url.searchParams.get("generator") !== "search") return undefined;
      const phrase = url.searchParams.get("gsrsearch")!;
      searched.push(phrase);
      if (phrase !== "Chapter 2") return { batchcomplete: true };
      return { query: { pages: [{ title: "Update 1.2", index: 1, extract: "Update 1.2 was released on 11 September 2025 as the first major content update for Dune: Awakening." }] } };
    });
    const client = new WebLookupClient({ gameWikiUrl: GAME, steamNewsAppId: 0, perMinute: 10, userAgent: "test", fetcher });
    const found = await client.research("when was Chapter 2 for Dune: Awakening released?");
    expect(searched).toEqual(["Chapter 2 Dune Awakening released", "Chapter 2"]);
    expect(found[0]).toMatchObject({ title: "Update 1.2", summary: expect.stringContaining("11 September 2025") });
  });

  it("finds the game wiki page for a question that names the game", async () => {
    const fetcher = fakeFetch((url) => {
      if (url.origin !== GAME) return undefined;
      if (url.searchParams.get("list") === "search") return url.searchParams.get("srsearch") === "Chapter 2" ? { query: { search: [{ title: "Chapter 2" }] } } : { query: { search: [] } };
      if (url.searchParams.get("prop") === "extracts") return { query: { pages: [{ title: "Update 1.2", extract: "Update 1.2 was released on 11 September 2025 as the first major content update." }] } };
      return undefined;
    });
    const client = new WebLookupClient({ gameWikiUrl: GAME, steamNewsAppId: 0, perMinute: 10, userAgent: "test", fetcher });
    expect(await client.lookup("Chapter 2 for Dune: Awakening released")).toMatchObject({ title: "Chapter 2", summary: expect.stringContaining("11 September 2025") });
  });

  it("reads the game's official Steam news for patch questions, English posts only", async () => {
    const fetcher = fakeFetch((url) => {
      if (url.origin !== "https://api.steampowered.com") return undefined;
      expect(url.searchParams.get("appid")).toBe("1172710");
      return { appnews: { newsitems: [
        { title: "Dune: Awakening - Hotfix 1.6.0.1 Patch Notes", contents: "[h2]FIXES[/h2] Fixed a crash when entering the [b]Polar Sink[/b]. https://example.test/x", date: Date.UTC(2026, 11, 3) / 1_000, url: "https://store.steampowered.com/news/1" },
        { title: "Создатели Dune", contents: "Обновление для Polar Sink уже доступно для всех.", date: Date.UTC(2026, 11, 4) / 1_000, url: "https://store.steampowered.com/news/2" },
        { title: "Community Spotlight", contents: "Look at these amazing player bases built this month.", date: Date.UTC(2026, 10, 20) / 1_000, url: "https://store.steampowered.com/news/3" },
      ] } };
    });
    const client = new WebLookupClient({ perMinute: 10, userAgent: "test", fetcher });
    const found = await client.research("what did the latest hotfix fix?");
    expect(found[0]).toEqual({ title: "Dune: Awakening - Hotfix 1.6.0.1 Patch Notes", summary: "Posted 2026-12-03. FIXES Fixed a crash when entering the Polar Sink.", url: "https://store.steampowered.com/news/1", source: "Dune: Awakening news on Steam" });
    expect(found.some((entry) => entry.title.startsWith("Создатели"))).toBe(false);
    expect(steamText("[img]{STEAM_CLAN_IMAGE}/a.png[/img][list][*]One &amp; two[/list]")).toBe("One & two");
  });
});
