import { describe, expect, it, vi } from "vitest";

import { DatabaseViewerUnsupportedError, type DatabaseExchange } from "../../../src/infrastructure/http/dashboard/DashboardDatabaseClient.js";
import { ViewerRefusal } from "../../../src/infrastructure/database/viewer/DatabaseViewerRepository.js";
import { DatabaseViewer } from "../../../src/modules/system/DatabaseViewer.js";

const ID = "4f1c2a8e-3b7d-4c6a-9e21-0d5b8f7a6c31";
const options = () => ({ version: () => "2.0.31", warn: vi.fn(), info: vi.fn() });

describe("database viewer", () => {
  it("answers the dashboard's requests and sends the answers on the very next check", async () => {
    const sent: DatabaseExchange[] = [];
    const exchange = vi
      .fn()
      .mockImplementationOnce((body: DatabaseExchange) => (sent.push(body), Promise.resolve({ pollMs: 2_000, requests: [{ id: ID, kind: "tables" }] })))
      .mockImplementationOnce((body: DatabaseExchange) => (sent.push(body), Promise.resolve({ pollMs: 15_000, requests: [] })));
    const storage = { tables: vi.fn(() => Promise.resolve([{ schema: "public", name: "t", estimatedRows: 1, columns: [] }])), rows: vi.fn() };
    const viewer = new DatabaseViewer({ exchange }, storage, options());
    expect(await viewer.check()).toBe(0);
    expect(await viewer.check()).toBe(15_000);
    expect(sent[0]!.answers).toEqual([]);
    expect(sent[1]!.answers).toEqual([{ id: ID, ok: true, result: { kind: "tables", tables: [{ schema: "public", name: "t", estimatedRows: 1, columns: [] }] } }]);
  });

  it("passes a refusal on as the owner's error and keeps answers when a check fails", async () => {
    const exchange = vi
      .fn()
      .mockResolvedValueOnce({ pollMs: 2_000, requests: [{ id: ID, kind: "rows", schema: "public", table: "nope", offset: 0, limit: 25, orderBy: null, descending: false, filter: null }] })
      .mockRejectedValueOnce(new Error("HTTP 503"))
      .mockResolvedValueOnce({ pollMs: 2_000, requests: [] });
    const storage = { tables: vi.fn(), rows: vi.fn(() => Promise.reject(new ViewerRefusal("That table does not exist."))) };
    const log = options();
    const viewer = new DatabaseViewer({ exchange }, storage, { ...log, retryMs: 1 });
    await viewer.check();
    expect(await viewer.check()).toBe(1);
    expect(log.warn).toHaveBeenCalledOnce();
    await viewer.check();
    expect(exchange.mock.calls[2]![0].answers).toEqual([{ id: ID, ok: false, error: "That table does not exist." }]);
    expect(log.info).toHaveBeenCalledWith("Database viewer checks with the dashboard work again.");
  });

  it("stops asking an older dashboard", async () => {
    const viewer = new DatabaseViewer({ exchange: vi.fn().mockRejectedValue(new DatabaseViewerUnsupportedError()) }, { tables: vi.fn(), rows: vi.fn() }, options());
    expect(await viewer.check()).toBe(-1);
  });
});
