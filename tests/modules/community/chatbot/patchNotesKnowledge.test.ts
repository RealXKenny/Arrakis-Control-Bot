import { describe, expect, it } from "vitest";

import { patchNotesEntries } from "../../../../src/modules/community/chatbot/patchNotesKnowledge.js";

const post = { id: "7", title: "Dune: Awakening &#8211; 1.5.0 Patch Notes", publishedAt: "2026-12-01T00:00:00Z", modifiedAt: "2026-12-01T00:00:00Z", link: "https://duneawakening.com/news/x/", html: `<p>${"Fixed a thing. ".repeat(200)}</p>` };

describe("chatbot patch notes (#201)", () => {
  it("gives a short extract with the link, marking the newest", () => {
    const [newest, older] = patchNotesEntries([post, { ...post, id: "6" }]);
    expect(newest?.title).toBe("Latest patch notes: 1.5.0 Patch Notes");
    expect(newest?.link).toBe(post.link);
    expect(newest!.answer.length).toBeLessThan(800);
    expect(older?.title).toBe("Patch notes: 1.5.0 Patch Notes");
  });
});
