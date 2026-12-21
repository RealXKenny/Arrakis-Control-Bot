import { describe, expect, it } from "vitest";

import { loadTicketAssistantConfig } from "../../../src/infrastructure/config/ticketAssistant.js";

describe("ticket helper settings", () => {
  it("is off unless TICKET_ASSISTANT is on", () => {
    expect(loadTicketAssistantConfig({})).toBeUndefined();
    expect(loadTicketAssistantConfig({ TICKET_ASSISTANT: "false" })).toBeUndefined();
  });

  it("defaults to four answers, every staff role and player reports straight to staff", () => {
    expect(loadTicketAssistantConfig({ TICKET_ASSISTANT: "true" })).toEqual({ maxReplies: 4, staffRoleIds: [], staffOnlyCategories: ["Report a Player"] });
  });

  it("reads custom limits, roles and categories", () => {
    expect(loadTicketAssistantConfig({
      TICKET_ASSISTANT: "on", TICKET_ASSISTANT_MAX_REPLIES: "2", TICKET_ASSISTANT_STAFF_ROLE_IDS: "700000000000000007, 700000000000000008", TICKET_ASSISTANT_SKIP_CATEGORIES: "player-report,account-linking",
    })).toEqual({ maxReplies: 2, staffRoleIds: ["700000000000000007", "700000000000000008"], staffOnlyCategories: ["Report a Player", "Account & Linking"] });
    expect(loadTicketAssistantConfig({ TICKET_ASSISTANT: "true", TICKET_ASSISTANT_SKIP_CATEGORIES: "" })?.staffOnlyCategories).toEqual([]);
  });

  it("rejects bad values", () => {
    expect(() => loadTicketAssistantConfig({ TICKET_ASSISTANT: "maybe" })).toThrow("TICKET_ASSISTANT");
    expect(() => loadTicketAssistantConfig({ TICKET_ASSISTANT: "true", TICKET_ASSISTANT_MAX_REPLIES: "0" })).toThrow("TICKET_ASSISTANT_MAX_REPLIES");
    expect(() => loadTicketAssistantConfig({ TICKET_ASSISTANT: "true", TICKET_ASSISTANT_STAFF_ROLE_IDS: "staff" })).toThrow("TICKET_ASSISTANT_STAFF_ROLE_IDS");
    expect(() => loadTicketAssistantConfig({ TICKET_ASSISTANT: "true", TICKET_ASSISTANT_SKIP_CATEGORIES: "bugs" })).toThrow("unknown category");
  });
});
