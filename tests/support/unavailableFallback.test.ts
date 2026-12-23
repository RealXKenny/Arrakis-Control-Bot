import { InteractionHandlerTypes, type InteractionHandler } from "@sapphire/framework";
import type { ButtonInteraction } from "discord.js";
import { describe, expect, it } from "vitest";

import { DuelButtonHandler } from "../../src/interaction-handlers/economy/duel/duel-button.js";
import { UnavailableMessageComponent } from "../../src/interaction-handlers/system/fallbacks/unavailable-component.js";

const duel = Object.assign(Object.create(DuelButtonHandler.prototype) as InteractionHandler, { interactionHandlerType: InteractionHandlerTypes.Button });
const fallback = Object.assign(Object.create(UnavailableMessageComponent.prototype) as InteractionHandler, { interactionHandlerType: InteractionHandlerTypes.MessageComponent });

const takenByFallback = async (customId: string): Promise<boolean> => {
  const interaction = { customId, isButton: () => true, isAnySelectMenu: () => false, isModalSubmit: () => false } as unknown as ButtonInteraction;
  const self = Object.create(fallback, { container: { value: { stores: { get: () => new Map([["duel", duel], ["fallback", fallback]]) } } } }) as UnavailableMessageComponent;
  return (await UnavailableMessageComponent.prototype.parse.call(self, interaction)).isSome();
};

describe("unavailable control fallback", () => {
  it("leaves a press that another handler owns alone", async () => {
    expect(await takenByFallback("duel:d:456084885220884480:1005581558188605591:coin:2:1585362388599705782")).toBe(false);
  });

  it("still answers a control nothing handles", async () => {
    expect(await takenByFallback("retired-button")).toBe(true);
  });
});
