import { describe, expect, it } from "vitest";
import { loadPresenceAlertConfig } from "../../../src/infrastructure/config/presenceAlerts.js";

describe("offline alert configuration", () => {
  it("is off without watched accounts", () => {
    expect(loadPresenceAlertConfig({})).toBeUndefined();
    expect(loadPresenceAlertConfig({ PRESENCE_ALERT_USER_IDS: " , ", PRESENCE_ALERT_DM_USER_IDS: "100000000000000001" })).toBeUndefined();
  });

  it("reads watched accounts, recipients and the offline wait", () => {
    expect(loadPresenceAlertConfig({ PRESENCE_ALERT_USER_IDS: "100000000000000001" })).toEqual({ watchedUserIds: ["100000000000000001"], recipientUserIds: [], offlineMinutes: 2, backOnline: true });
    expect(loadPresenceAlertConfig({
      PRESENCE_ALERT_USER_IDS: " 100000000000000001,100000000000000002,100000000000000001 ",
      PRESENCE_ALERT_DM_USER_IDS: "100000000000000003",
      PRESENCE_ALERT_OFFLINE_MINUTES: "0",
      PRESENCE_ALERT_BACK_ONLINE: " Off ",
    })).toEqual({ watchedUserIds: ["100000000000000001", "100000000000000002"], recipientUserIds: ["100000000000000003"], offlineMinutes: 0, backOnline: false });
  });

  it("refuses values that are not user IDs or minutes", () => {
    expect(() => loadPresenceAlertConfig({ PRESENCE_ALERT_USER_IDS: "kenny" })).toThrow("PRESENCE_ALERT_USER_IDS");
    expect(() => loadPresenceAlertConfig({ PRESENCE_ALERT_USER_IDS: "100000000000000001", PRESENCE_ALERT_DM_USER_IDS: "12" })).toThrow("PRESENCE_ALERT_DM_USER_IDS");
    expect(() => loadPresenceAlertConfig({ PRESENCE_ALERT_USER_IDS: "100000000000000001", PRESENCE_ALERT_OFFLINE_MINUTES: "61" })).toThrow("PRESENCE_ALERT_OFFLINE_MINUTES");
    expect(() => loadPresenceAlertConfig({ PRESENCE_ALERT_USER_IDS: "100000000000000001", PRESENCE_ALERT_OFFLINE_MINUTES: "1.5" })).toThrow("PRESENCE_ALERT_OFFLINE_MINUTES");
    expect(() => loadPresenceAlertConfig({ PRESENCE_ALERT_USER_IDS: "100000000000000001", PRESENCE_ALERT_BACK_ONLINE: "maybe" })).toThrow("PRESENCE_ALERT_BACK_ONLINE");
  });
});
