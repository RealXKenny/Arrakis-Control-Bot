import { MessageFlags, type ButtonInteraction } from "discord.js";
import { createLogger } from "../../../client/logger.js";
import { safeStormAlertConfig } from "./stormAnnouncement.js";

const logger = createLogger("CORIOLIS STORM");

interface AlertMember {
  roles: { cache: { has(id: string): boolean }; add(id: string, reason?: string): Promise<unknown>; remove(id: string, reason?: string): Promise<unknown> };
}

/** Adds or removes an alert role (storm alerts by default, or reboot or spice alerts) for the member who pressed the button. */
async function toggleStormAlertRole(member: AlertMember, roleId: string, kind: "storm" | "reboot" | "spice" = "storm"): Promise<"added" | "removed"> {
  const name = kind === "storm" ? "Coriolis storm alerts" : kind === "reboot" ? "server reboot alerts" : "Deep Desert spice alerts";
  if (member.roles.cache.has(roleId)) {
    await member.roles.remove(roleId, `Turned off ${name}`);
    return "removed";
  }
  await member.roles.add(roleId, `Turned on ${name}`);
  return "added";
}

async function handleStormAlertToggle(interaction: ButtonInteraction): Promise<void> {
  await interaction.deferReply({ flags: MessageFlags.Ephemeral });
  const config = safeStormAlertConfig();
  if (!config || !interaction.inCachedGuild()) {
    await interaction.editReply({ content: "Storm alerts aren't set up on this server.", allowedMentions: { parse: [] } });
    return;
  }
  try {
    const result = await toggleStormAlertRole(interaction.member, config.roleId);
    await interaction.editReply({
      content: result === "added"
        ? `🔔 Storm alerts are **on**. You'll be pinged ${config.leads.map((lead) => `${lead}`).join(" and ")} minutes before each Coriolis storm. Press the button again to turn them off.`
        : "🔕 Storm alerts are **off**. Press the button again any time to turn them back on.",
      allowedMentions: { parse: [] },
    });
  } catch (error: unknown) {
    logger.error("Unable to change the storm alert role. Check that the bot has Manage Roles and its role is above the alert role.", error);
    await interaction.editReply({ content: "I couldn't change your storm alerts right now. Please let the staff know.", allowedMentions: { parse: [] } });
  }
}

export { handleStormAlertToggle, toggleStormAlertRole };
