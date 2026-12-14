import { createPanelStorage } from "../../../helpers/panelStorage.js";
import { Collection, type Client, type MessageCreateOptions } from "discord.js";
import { describe, expect, it, vi } from "vitest";

import { ensureServerInfoPanel } from "../../../../src/modules/server/information/serverInfoPanel.js";
import { CONFIG_SCRIPT_NAME, buildConfigScript } from "../../../../src/modules/server/information/playerConfig.js";
import { DISCORD_LIMITS, countComponents, countDisplayableText } from "../../../../src/shared/discord/discordLimits.js";

function setup(existingMessages = new Collection()) {
  const send = vi.fn().mockResolvedValue({ id: "panel" });
  const channel = { id: "server-info",
    isSendable: () => true,
    messages: { fetch: vi.fn().mockResolvedValue(existingMessages) },
    send,
  };
  const client = { panelStorage: createPanelStorage(),
    user: { id: "bot" },
    channels: { fetch: vi.fn().mockResolvedValue(channel) },
  } as unknown as Client;

  return { client, send };
}

describe("server information panel", () => {
  it("publishes the complete configuration as two messages within Discord limits", async () => {
    const { client, send } = setup();

    await ensureServerInfoPanel(client, "server-info");

    expect(send).toHaveBeenCalledTimes(2);

    const messages = send.mock.calls.map(([payload]) => payload as MessageCreateOptions);
    const componentJson = messages.map(({ components }) => JSON.parse(JSON.stringify(components)) as unknown);

    for (const components of componentJson) {
      expect(countDisplayableText(components)).toBeLessThanOrEqual(DISCORD_LIMITS.componentDisplayableText);
      expect(countComponents(components)).toBeLessThanOrEqual(DISCORD_LIMITS.componentCount);
    }

    const combined = JSON.stringify(componentJson);
    expect(combined).toContain("m_MaxNumLandclaimSegments=9");
    expect(combined).toContain("m_BaseBackupToolTimeRestrictionInSeconds=1800");
    expect(combined).toContain("PlayerInventoryStartingVolumeCapacity=500.0");
    // The one-line Landsraad block is a file next to the script, not a wall of text in the panel.
    expect(combined).not.toContain("m_TaskGoalAmount=56000");
    expect(combined).toContain("attachment://crimson-skies-landsraad.ini");
    const landsraad = messages[1].files?.find((file) => typeof file === "object" && file !== null && "name" in file && file.name === "crimson-skies-landsraad.ini") as { attachment: Buffer } | undefined;
    expect(landsraad?.attachment.toString("utf8")).toContain("[/Script/DuneSandbox.LandsraadSettings]\r\nData=(m_NumberOfWeeksTermRetention=4");
    expect(landsraad?.attachment.toString("utf8")).toContain("m_TaskGoalAmount=56000");
    // No generic "Arrakis Control / Response" banner between the two messages.
    expect(combined).not.toContain("arrakis-temporary-response.png");
    expect(messages[1].files).toHaveLength(2);
    expect(combined).toContain("Vehicle.MaxVehiclesPerPlayer=100");
    expect(combined).toContain("PolarCap_1");
    expect(combined).toContain("m_WaterConsumptionInStormMultiplier=2.0");
    expect(combined).toContain("m_DefaultBuildAndFillTimeInSeconds=0.100000");
    expect(combined).toContain(`attachment://${CONFIG_SCRIPT_NAME}`);
    expect(messages[1].files?.some((file) => typeof file === "object" && file !== null && "name" in file && file.name === CONFIG_SCRIPT_NAME)).toBe(true);
  });

  it("builds an ASCII PowerShell script with the panel's settings and the retired lines to remove", () => {
    const script = buildConfigScript();
    expect([...script].every((char) => char.charCodeAt(0) < 128)).toBe(true);
    expect(script).toContain("\r\n");
    expect(script).toContain("m_MaxNumLandclaimSegments=9");
    expect(script).toContain("m_ControlPointsPerCycle=2");
    expect(script).toContain("Vehicle.MaxVehiclesPerPlayer=100");
    expect(script).toContain("Do you want fast build? (y/n)");
    expect(script).toContain("if ($wantFast) { $gameText = $gameText + \"`r`n\" + $fastBuild }");
    expect(script).toContain("'/Script/DuneSandbox.DuneGameMode'");
    expect(script).toContain("'/Script/DuneSandbox.LandsraadSettings'");
    expect(script.match(/\r\n'@\r\n/g)).toHaveLength(4);
  });
});
