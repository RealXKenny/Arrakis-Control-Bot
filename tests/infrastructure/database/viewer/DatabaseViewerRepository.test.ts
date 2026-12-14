import { describe, expect, it, vi } from "vitest";

import { cellText, DatabaseViewerRepository, ViewerRefusal } from "../../../../src/infrastructure/database/viewer/DatabaseViewerRepository.js";
import type { ViewerRowsRequest } from "../../../../src/infrastructure/http/dashboard/DashboardDatabaseClient.js";

type Query = { text: string; values?: unknown[] };

function fakePool(answer: (query: Query) => { rows: unknown[]; fields?: Array<{ name: string }> }) {
  const queries: Query[] = [];
  const client = {
    query: vi.fn((text: string | { text: string; values?: unknown[] }, values?: unknown[]) => {
      const query = typeof text === "string" ? { text, values } : text;
      queries.push(query);
      if (/^(BEGIN|SET LOCAL|COMMIT|ROLLBACK)/.test(query.text)) return Promise.resolve({ rows: [] });
      return Promise.resolve(answer(query));
    }),
    release: vi.fn(),
  };
  return { pool: { connect: vi.fn(() => Promise.resolve(client)) } as never, queries, client };
}

const columns = [
  { schema: "public", name: "tickets", column: "id", type: "integer", nullable: false },
  { schema: "public", name: "tickets", column: "channel_id", type: "text", nullable: false },
  { schema: "public", name: "tickets", column: "api_token", type: "text", nullable: true },
];

const request: ViewerRowsRequest = { kind: "rows", schema: "public", table: "tickets", offset: 0, limit: 25, orderBy: null, descending: false, filter: null };

function ticketsPool() {
  return fakePool((query) => {
    if (query.text.includes("information_schema.columns")) return { rows: columns };
    if (query.text.includes("pg_index")) return { rows: [{ column: "id" }] };
    if (query.text.includes("count(*)")) return { rows: [{ total: 2 }] };
    return {
      fields: [{ name: "id" }, { name: "channel_id" }, { name: "api_token" }],
      rows: [[1, "300000000000000001", "real-secret"], [2, "300000000000000002", null]],
    };
  });
}

describe("database viewer repository", () => {
  it("lists tables with their columns and estimates inside a read-only transaction", async () => {
    const { pool, queries, client } = fakePool((query) =>
      query.text.includes("pg_class") ? { rows: [{ schema: "public", name: "tickets", estimate: "42" }] } : { rows: columns },
    );
    const tables = await new DatabaseViewerRepository(pool).tables();
    expect(tables).toEqual([{ schema: "public", name: "tickets", estimatedRows: 42, columns: [
      { name: "id", type: "integer", nullable: false, hidden: false },
      { name: "channel_id", type: "text", nullable: false, hidden: false },
      { name: "api_token", type: "text", nullable: true, hidden: true },
    ] }]);
    expect(queries[0]!.text).toBe("BEGIN READ ONLY");
    expect(queries[1]!.text).toMatch(/SET LOCAL statement_timeout = 5000/);
    expect(queries.at(-1)!.text).toBe("COMMIT");
    expect(client.release).toHaveBeenCalledOnce();
  });

  it("pages rows by the primary key, hides secret columns and keeps NULL", async () => {
    const { pool, queries } = ticketsPool();
    const page = await new DatabaseViewerRepository(pool).rows(request);
    expect(page.rows).toEqual([["1", "300000000000000001", "[hidden]"], ["2", "300000000000000002", null]]);
    expect(page).toMatchObject({ total: 2, totalCapped: false, orderBy: "id", descending: false });
    const select = queries.find((query) => query.text.startsWith("SELECT * FROM"))!;
    expect(select.text).toBe('SELECT * FROM "public"."tickets"  ORDER BY "id" ASC NULLS LAST LIMIT 25 OFFSET 0');
  });

  it("filters with a parameter, never with the member's text in the SQL", async () => {
    const { pool, queries } = ticketsPool();
    await new DatabaseViewerRepository(pool).rows({ ...request, orderBy: "channel_id", descending: true, filter: { column: "channel_id", contains: "50%_off" } });
    const select = queries.find((query) => query.text.startsWith("SELECT * FROM"))!;
    expect(select.text).toContain('WHERE "channel_id"::text ILIKE $1');
    expect(select.text).toContain('ORDER BY "channel_id" DESC');
    expect(select.values).toEqual(["%50\\%\\_off%"]);
    expect(select.text).not.toContain("50%");
  });

  it("refuses tables and columns that are not in the catalog, and secret filter columns", async () => {
    const repository = new DatabaseViewerRepository(ticketsPool().pool);
    await expect(repository.rows({ ...request, orderBy: "missing" })).rejects.toBeInstanceOf(ViewerRefusal);
    await expect(repository.rows({ ...request, filter: { column: "api_token", contains: "a" } })).rejects.toThrow("cannot be searched");
    const empty = fakePool(() => ({ rows: [] }));
    await expect(new DatabaseViewerRepository(empty.pool).rows(request)).rejects.toThrow("does not exist");
    expect(empty.queries.some((query) => query.text === "ROLLBACK")).toBe(true);
  });

  it("turns values into bounded text", () => {
    expect(cellText(null)).toBeNull();
    expect(cellText(new Date("2026-12-14T00:00:00.000Z"))).toBe("2026-12-14T00:00:00.000Z");
    expect(cellText(Buffer.from("abc"))).toBe("<3 bytes>");
    expect(cellText({ a: 1n })).toBe('{"a":"1"}');
    expect(cellText("x".repeat(10), 4)).toBe("xxxx…");
  });
});
