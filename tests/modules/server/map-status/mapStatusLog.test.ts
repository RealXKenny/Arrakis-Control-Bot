import { describe, expect, it, vi } from "vitest";
import { createMapStatusPoll, readMapSnapshot } from "../../../../src/modules/server/map-status/mapStatusLog.js";

const response = (...rows: [number, string, string][]) => ({ data: { partitions: rows.map(([partitionId, map, status]) => ({ partitionId, map, label: map, status })) } });

describe("map status log", () => {
  it("treats an answer without worlds as unreadable, not as every map stopping", () => {
    expect(readMapSnapshot(response())).toBeNull();
    expect(readMapSnapshot({})).toBeNull();
  });

  it("reports only what changed after the first read", async () => {
    const call = vi.fn()
      .mockResolvedValueOnce(response([1, "Overmap", "Ready"], [2, "DeepDesert_1", "Ready"]))
      .mockResolvedValueOnce(response())
      .mockResolvedValueOnce(response([1, "Overmap", "Ready"], [2, "DeepDesert_1", "Not Running"]));
    const send = vi.fn().mockResolvedValue(undefined);
    const poll = createMapStatusPoll({ api: { call }, send });
    await poll();
    await poll();
    expect(send).not.toHaveBeenCalled();
    await poll();
    expect(send).toHaveBeenCalledExactlyOnceWith([expect.stringContaining("Ready → Not Running")]);
    expect(call).toHaveBeenCalledWith("GET", "/api/map/status");
  });
});
