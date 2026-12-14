import { describe, expect, it } from "vitest";

import { attachRequestId } from "../../../src/infrastructure/http/dashboard/dashboardRequest.js";
import { requestReference } from "../../../src/modules/system/requestReference.js";
import { translate } from "../../../src/shared/i18n/botPhrases.js";

describe("request reference line", () => {
  it("names the dashboard request id on its own small line", () => {
    expect(requestReference(attachRequestId(new Error("boom"), "bot-1234abcd"))).toBe("\n-# Request id: `bot-1234abcd`. Staff can find it in the bot and dashboard logs.");
  });

  it("is empty when the failure never reached the dashboard client", () => {
    expect(requestReference(new Error("boom"))).toBe("");
    expect(requestReference(undefined)).toBe("");
  });

  it("is translated with the rest of the reply and keeps the id", () => {
    const reply = `Your bank is unavailable right now. Please try again shortly.${requestReference(attachRequestId(new Error("boom"), "bot-1234abcd"))}`;
    const german = translate("de", reply);
    expect(german.split("\n")[1]).toBe("-# Anfrage-ID: `bot-1234abcd`. Das Team findet sie in den Logs von Bot und Dashboard.");
    expect(translate("ja", reply).split("\n")[1]).toContain("`bot-1234abcd`");
  });
});
