import { beforeEach, describe, expect, it, vi } from "vitest";
import { SuggestionRepository } from "../../../../src/infrastructure/database/suggestions/SuggestionRepository.js";

const query = vi.fn();
const pool = { query };
const featureRow = {
  id: "42", guild_id: "guild", name: "Desert heat", keywords: "heat", reference_url: null, status: "in_progress", created_by: "staff",
  created_at: "2026-11-20T12:00:00Z", implemented_at: null, linked_count: "3",
};

describe("SuggestionRepository", () => {
  beforeEach(() => query.mockReset());

  it("creates its tables idempotently", async () => {
    query.mockResolvedValue({ rows: [] });
    await new SuggestionRepository(pool as never).initialize();
    const sql = String(query.mock.calls[0]?.[0]);
    for (const table of ["suggestion_posts", "suggestion_features", "suggestion_feature_links", "suggestion_work_links"]) expect(sql).toContain(`CREATE TABLE IF NOT EXISTS ${table}`);
    expect(sql).not.toMatch(/DROP|TRUNCATE/i);
  });

  it("maps posts and keeps tag arrays safe", async () => {
    query.mockResolvedValue({ rows: [{ thread_id: "t", guild_id: "g", forum_id: "f", author_id: null, title: "Title", body: "", tag_ids: ["a", 5], panel_message_id: "m", created_at: "2026-11-01T00:00:00Z" }] });
    const [post] = await new SuggestionRepository(pool as never).listPosts("g", "f", 10);
    expect(post).toMatchObject({ threadId: "t", tagIds: ["a"], panelMessageId: "m" });
    expect(post?.createdAt).toBeInstanceOf(Date);
    expect(query.mock.calls[0]?.[1]).toEqual(["g", "f", 10]);
  });

  it("adds and maps the staff panel and lock columns", async () => {
    query.mockResolvedValue({ rows: [] });
    const repository = new SuggestionRepository(pool as never);
    await repository.initialize();
    const sql = String(query.mock.calls[0]?.[0]);
    expect(sql).toContain("ADD COLUMN IF NOT EXISTS staff_message_id TEXT");
    expect(sql).toContain("ADD COLUMN IF NOT EXISTS closed_at TIMESTAMPTZ");
    query.mockResolvedValue({ rows: [{ thread_id: "t", guild_id: "g", forum_id: "f", author_id: null, title: "T", body: "", tag_ids: [], panel_message_id: null, staff_message_id: "s", closed_at: "2026-11-02T00:00:00Z", created_at: "2026-11-01T00:00:00Z" }] });
    const [post] = await repository.listPosts("g", "f", 1);
    expect(post).toMatchObject({ staffMessageId: "s" });
    expect(post?.closedAt).toBeInstanceOf(Date);
    query.mockClear();
    await repository.updateStaffMessage("t", "s2");
    await repository.markClosed("t", null);
    expect(query.mock.calls.map((call) => call[1])).toEqual([["t", "s2"], ["t", null]]);
  });

  it("bounds stored post text and keeps an existing panel id", async () => {
    query.mockResolvedValue({ rows: [] });
    await new SuggestionRepository(pool as never).upsertPost({ threadId: "t", guildId: "g", forumId: "f", authorId: "a", title: "x".repeat(300), body: "y".repeat(5_000), tagIds: [], panelMessageId: null, createdAt: new Date() });
    const [sql, params] = query.mock.calls[0] as [string, unknown[]];
    expect(sql).toContain("COALESCE(EXCLUDED.panel_message_id, suggestion_posts.panel_message_id)");
    expect(String(params[4])).toHaveLength(200);
    expect(String(params[5])).toHaveLength(4_000);
  });

  it("keeps feature ids as decimal strings and rejects malformed ids without querying", async () => {
    query.mockResolvedValue({ rows: [featureRow] });
    const repository = new SuggestionRepository(pool as never);
    await expect(repository.feature("guild", "42")).resolves.toMatchObject({ id: "42", linkedCount: 3, status: "in_progress" });
    query.mockClear();
    await expect(repository.feature("guild", "42; DROP TABLE x")).resolves.toBeNull();
    await expect(repository.linkedThreadIds("nope")).resolves.toEqual([]);
    await repository.linkThreads("1", [], "staff");
    expect(query).not.toHaveBeenCalled();
  });

  it("escapes LIKE wildcards in feature searches", async () => {
    query.mockResolvedValue({ rows: [] });
    await new SuggestionRepository(pool as never).listFeatures("guild", "100%_done", 25);
    expect(query.mock.calls[0]?.[1]).toEqual(["guild", "100\\%\\_done", 25]);
  });

  it("stores GitHub work links with bounded text and finds merged work a release has not shipped", async () => {
    query.mockResolvedValue({ rows: [{ thread_id: "t" }] });
    const repository = new SuggestionRepository(pool as never);
    const mergedAt = new Date("2026-11-20T00:00:00Z");
    await repository.saveWorkLink({ threadId: "t", itemKey: "pull:o/r:1", repo: "o/r", kind: "pull", title: "x".repeat(400), url: "https://github.com/o/r/pull/1", status: "in_progress", at: mergedAt, mergedAt });
    expect(String((query.mock.calls[0]?.[1] as unknown[])[4])).toHaveLength(200);
    await expect(repository.unshippedThreadIds("o/r", mergedAt, 50)).resolves.toEqual(["t"]);
    const [sql, params] = query.mock.calls[1] as [string, unknown[]];
    expect(sql).toContain("merged_at <= $2");
    expect(sql).toContain("shipped.status = 'implemented'");
    expect(params).toEqual(["o/r", mergedAt, 50]);
  });
});
