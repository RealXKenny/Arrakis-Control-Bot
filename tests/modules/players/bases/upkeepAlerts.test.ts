import { describe, expect, it } from "vitest";

import type { DashboardReminder } from "../../../../src/infrastructure/http/dashboard/DashboardReminderClient.js";
import { UPKEEP_ALERTS_OFF_ID, upkeepAlertComponents, upkeepAlertReply } from "../../../../src/modules/players/bases/upkeepAlerts.js";
import { isKnownComponentInteraction } from "../../../../src/support/interactions/componentCustomIds.js";
import { translate } from "../../../../src/shared/i18n/botPhrases.js";

const reminder = (kind: DashboardReminder["kind"]): DashboardReminder => ({
  id: "x",
  kind,
  delivery: { mode: "dm", channelId: null },
  recipients: ["123456789012345678"],
  title: "t",
  text: "t",
  url: "https://dash.example/upkeep",
} as DashboardReminder);

describe("upkeep DM opt-in from Discord", () => {
  it("answers each setting in English the translator knows", () => {
    const replies = [
      upkeepAlertReply({ status: "ok", enabled: true, url: "https://dash.example/upkeep" }),
      upkeepAlertReply({ status: "ok", enabled: false, url: "https://dash.example/upkeep" }),
      upkeepAlertReply({ status: "unlinked" }),
      upkeepAlertReply({ status: "limited" }),
      upkeepAlertReply({ status: "unavailable" }),
    ];
    expect(replies[0]).toContain("Upkeep DMs are on");
    expect(replies[1]).toContain("/base alerts");
    expect(new Set(replies).size).toBe(5);
    for (const reply of replies) expect(translate("de", reply), reply).not.toBe(reply);
  });

  it("puts a Turn off button only under upkeep DMs", () => {
    expect(upkeepAlertComponents(reminder("market-price"))).toEqual([]);
    const row = upkeepAlertComponents(reminder("upkeep-low"))[0]!.toJSON();
    expect(row.components).toEqual([expect.objectContaining({ custom_id: UPKEEP_ALERTS_OFF_ID, label: "Turn off upkeep DMs" })]);
    // Known to the bot's component router, so a press is not answered as an expired button.
    const press = { isButton: () => true, customId: UPKEEP_ALERTS_OFF_ID } as never;
    expect(isKnownComponentInteraction(press)).toBe(true);
  });
});
