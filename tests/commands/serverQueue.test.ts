import { describe, expect, it } from "vitest";

import { queueMessage } from "../../src/command-actions/server/monitoring/queue.js";

describe("/server queue (#136)", () => {
  it("shows free slots, or that the server is full, without inventing a queue length", () => {
    expect(queueMessage(59, 60)).toContain("**1** free slot");
    expect(queueMessage(10, 60)).toContain("**50** free slots");
    expect(queueMessage(60, 60)).toContain("does not publish how long the queue is");
  });
});
