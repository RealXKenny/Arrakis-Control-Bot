import { ComponentType } from "discord.js";
import { describe, expect, it } from "vitest";
import { buildDonationPanel } from "../../../../src/modules/community/donations/donationPanel.js";
import { DISCORD_LIMITS, countComponents, countDisplayableText } from "../../../../src/shared/discord/discordLimits.js";

describe("donation panel", () => {
  it("shows the support text and a link button to the donation page within Discord limits", () => {
    const json = [buildDonationPanel("https://ko-fi.com/example").toJSON()];
    const text = JSON.stringify(json);

    expect(text).toContain("## Support the server");
    expect(text).toContain("[ko-fi.com/example](https://ko-fi.com/example)");
    expect(text).toContain("Thank you for being part of our community");
    const section = json[0]!.components.find((component) => component.type === ComponentType.Section);
    expect(section).toMatchObject({ accessory: { type: ComponentType.Button, style: 5, url: "https://ko-fi.com/example", label: "Donate on Ko-fi" } });
    expect(countComponents(json)).toBeLessThanOrEqual(DISCORD_LIMITS.componentCount);
    expect(countDisplayableText(json)).toBeLessThanOrEqual(DISCORD_LIMITS.componentDisplayableText);
  });
});
