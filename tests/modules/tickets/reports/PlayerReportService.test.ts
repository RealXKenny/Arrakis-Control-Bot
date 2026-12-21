import type { Pool } from "pg";
import { describe, expect, it, vi } from "vitest";

import { PlayerReportRepository, type PlayerReport, type PlayerReportStorage } from "../../../../src/infrastructure/database/tickets/PlayerReportRepository.js";
import { PlayerReportsUnsupportedError } from "../../../../src/infrastructure/http/dashboard/DashboardPlayerReportsClient.js";
import { PlayerReportService } from "../../../../src/modules/tickets/reports/PlayerReportService.js";

const report: PlayerReport = {
  ticketId: 7, guildId: "guild", reporterId: "223456789012345678", reportedName: "Feyd", reportedUserId: null, createdAt: new Date("2026-12-08T19:00:00.000Z"),
  outcome: "warning", note: null, resolvedBy: "400000000000000001", resolvedByName: "Gurney", resolvedAt: new Date("2026-12-08T20:00:00.000Z"), dashboardSentAt: null,
};

function storage(overrides: Partial<PlayerReportStorage> = {}): PlayerReportStorage {
  return {
    initialize: vi.fn().mockResolvedValue(undefined),
    create: vi.fn().mockResolvedValue(undefined),
    get: vi.fn().mockResolvedValue(report),
    resolve: vi.fn().mockResolvedValue(report),
    listUnsent: vi.fn().mockResolvedValue([report]),
    markSent: vi.fn().mockResolvedValue(undefined),
    ...overrides,
  };
}
const log = () => ({ info: vi.fn(), warn: vi.fn() });

describe("player report verdicts", () => {
  it("sends a new verdict to the dashboard and marks it sent", async () => {
    const store = storage();
    const send = vi.fn().mockResolvedValue(undefined);
    await expect(new PlayerReportService(store, { send }, log()).resolve(7, { outcome: "warning", note: null, resolvedBy: "400000000000000001", resolvedByName: "Gurney" })).resolves.toBe(report);
    expect(send).toHaveBeenCalledWith(expect.objectContaining({ id: "ticket-7", outcome: "warning", resolvedAt: "2026-12-08T20:00:00.000Z" }));
    expect(store.markSent).toHaveBeenCalledWith(7);
  });

  it("keeps the verdict when the dashboard fails, warns once and retries later", async () => {
    const store = storage();
    const logger = log();
    const send = vi.fn().mockRejectedValueOnce(new Error("HTTP 503")).mockRejectedValueOnce(new Error("HTTP 503")).mockResolvedValue(undefined);
    const service = new PlayerReportService(store, { send }, logger);
    await expect(service.resolve(7, { outcome: "warning", note: null, resolvedBy: "1", resolvedByName: null })).resolves.toBe(report);
    expect(store.markSent).not.toHaveBeenCalled();
    expect(await service.syncPending()).toBe(0);
    expect(logger.warn).toHaveBeenCalledOnce();
    expect(await service.syncPending()).toBe(1);
    expect(logger.info).toHaveBeenCalledOnce();
  });

  it("does not send twice when the verdict already exists, and stops for an older dashboard", async () => {
    const send = vi.fn().mockRejectedValue(new PlayerReportsUnsupportedError());
    const service = new PlayerReportService(storage({ resolve: vi.fn().mockResolvedValue(null) }), { send }, log());
    await expect(service.resolve(7, { outcome: "warning", note: null, resolvedBy: "1", resolvedByName: null })).resolves.toBeNull();
    expect(send).not.toHaveBeenCalled();
    expect(await service.syncPending()).toBe(0);
    expect(await service.syncPending()).toBe(0);
    expect(send).toHaveBeenCalledOnce();
  });

  it("works without a dashboard", async () => {
    const store = storage();
    expect(await new PlayerReportService(store, null, log()).syncPending()).toBe(0);
    expect(store.listUnsent).not.toHaveBeenCalled();
  });
});

describe("player report storage", () => {
  it("creates its table idempotently and records one verdict with parameterized SQL", async () => {
    const query = vi.fn().mockResolvedValue({ rows: [] });
    const repository = new PlayerReportRepository({ query } as unknown as Pool);
    await repository.initialize();
    expect(query.mock.calls[0]![0]).toContain("CREATE TABLE IF NOT EXISTS bot_player_reports");
    expect(query.mock.calls[0]![0]).toContain("REFERENCES tickets (id) ON DELETE CASCADE");
    await repository.create({ ticketId: 7, guildId: "g", reporterId: "r", reportedName: "Feyd", reportedUserId: null });
    expect(query).toHaveBeenLastCalledWith(expect.stringContaining("ON CONFLICT (ticket_id) DO NOTHING"), [7, "g", "r", "Feyd", null]);
    await expect(repository.resolve(7, { outcome: "duplicate", note: "x".repeat(600), resolvedBy: "s", resolvedByName: null })).resolves.toBeNull();
    expect(query.mock.calls.at(-1)![0]).toContain("AND outcome IS NULL");
    expect((query.mock.calls.at(-1)![1] as unknown[])[2]).toHaveLength(500);
  });
});
