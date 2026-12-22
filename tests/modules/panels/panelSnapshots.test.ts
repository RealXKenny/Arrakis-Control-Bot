import { describe, expect, it } from "vitest";

import { buildDonationPanel } from "../../../src/modules/community/donations/donationPanel.js";
import { buildFaqPanel } from "../../../src/modules/community/faq/faqPanel.js";
import { buildTicketPanel } from "../../../src/modules/tickets/ticketPanel.js";

/**
 * Stored copies of the bot's panels (#175): an unintended change to a panel's layout or wording shows up in review.
 * After an intended change, update the copies with `npx vitest run tests/modules/panels -u`.
 */
describe("panel snapshots", () => {
  it("keeps the ticket panel", () => {
    expect(buildTicketPanel().toJSON()).toMatchSnapshot();
  });

  it("keeps the FAQ panel", () => {
    expect(buildFaqPanel().map((container) => container.toJSON())).toMatchSnapshot();
  });

  it("keeps the donation panel", () => {
    expect(buildDonationPanel("https://ko-fi.com/example").toJSON()).toMatchSnapshot();
  });
});
