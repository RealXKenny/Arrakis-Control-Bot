import { MessageFlags } from "discord.js";
import { describe, expect, it } from "vitest";

import { buildWelcomePanel } from "../../../src/modules/community/welcome/welcomePanel.js";
import { withTranslateButton } from "../../../src/shared/discord/translateButton.js";

describe("welcome panel translation", () => {
  it("carries one Translate button once posted", () => {
    const posted = withTranslateButton({ components: [buildWelcomePanel("1")], flags: MessageFlags.IsComponentsV2 });
    const json = JSON.stringify(posted.components.map((component) => component.toJSON()));
    expect(json.match(/"custom_id":"translate-[a-z]+"/g)).toEqual(['"custom_id":"translate-post"']);
    // Below the panel, not inside it.
    expect(JSON.stringify(posted.components[0]!.toJSON())).not.toContain("translate-");
  });
});
