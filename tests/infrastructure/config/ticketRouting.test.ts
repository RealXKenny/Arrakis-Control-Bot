import { describe, expect, it } from "vitest";

import { CATEGORY_ROLE_KEYS, loadTicketRoutingConfig, ticketCategoryRole } from "../../../src/infrastructure/config/ticketRouting.js";
import { TICKET_CATEGORIES } from "../../../src/modules/tickets/ticketCategories.js";

const ROLE_A = "710000000000000071";
const ROLE_B = "720000000000000072";
const CHANNEL = "900000000000000009";

describe("ticket routing config (#77)", () => {
  it("is off with nothing set", () => {
    const config = loadTicketRoutingConfig({});
    expect(config).toEqual({ categoryRoles: {}, defaultRoleId: undefined, waitAlert: null });
    expect(ticketCategoryRole(config, "technical-support")).toBeUndefined();
  });

  it("has a role key for every ticket category", () => {
    expect(Object.keys(CATEGORY_ROLE_KEYS).sort()).toEqual(TICKET_CATEGORIES.map((category) => category.value).sort());
  });

  it("uses the category's role first, then the default role", () => {
    const config = loadTicketRoutingConfig({ TICKET_TECHNICAL_SUPPORT_ROLE_ID: ROLE_A, TICKET_STAFF_ROLE_ID: ROLE_B });
    expect(ticketCategoryRole(config, "technical-support")).toBe(ROLE_A);
    expect(ticketCategoryRole(config, "player-report")).toBe(ROLE_B);
    expect(ticketCategoryRole(undefined, "player-report")).toBeUndefined();
  });

  it("reads wait alerts and refuses bad values", () => {
    expect(loadTicketRoutingConfig({ TICKET_WAIT_ALERT_MINUTES: "30", TICKET_WAIT_ALERT_CHANNEL_ID: CHANNEL }).waitAlert).toEqual({ minutes: 30, channelId: CHANNEL });
    expect(loadTicketRoutingConfig({ TICKET_WAIT_ALERT_MINUTES: "0" }).waitAlert).toBeNull();
    expect(loadTicketRoutingConfig({ TICKET_WAIT_ALERT_MINUTES: "off" }).waitAlert).toBeNull();
    expect(() => loadTicketRoutingConfig({ TICKET_WAIT_ALERT_MINUTES: "30" })).toThrow(/TICKET_WAIT_ALERT_CHANNEL_ID/);
    expect(() => loadTicketRoutingConfig({ TICKET_WAIT_ALERT_MINUTES: "2", TICKET_WAIT_ALERT_CHANNEL_ID: CHANNEL })).toThrow(/5 to 10080/);
    expect(() => loadTicketRoutingConfig({ TICKET_WAIT_ALERT_MINUTES: "1.5", TICKET_WAIT_ALERT_CHANNEL_ID: CHANNEL })).toThrow(/whole number/);
    expect(() => loadTicketRoutingConfig({ TICKET_PLAYER_REPORT_ROLE_ID: "staff" })).toThrow(/TICKET_PLAYER_REPORT_ROLE_ID must be a role ID/);
  });
});
