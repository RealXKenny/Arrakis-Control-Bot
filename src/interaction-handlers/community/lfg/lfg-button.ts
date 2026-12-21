import { InteractionHandler, InteractionHandlerTypes } from "@sapphire/framework";
import { MessageFlags, PermissionFlagsBits, type ButtonInteraction } from "discord.js";

import { parseLfgButton } from "../../../modules/community/lfg/lfgPanel.js";
import { hasStaffRole } from "../../../support/access/staffAccess.js";
import { RateLimitedInteractionHandler } from "../../../support/interactions/RateLimitedInteractionHandler.js";

const ANSWERS = {
  joined: "You're in the group.",
  left: "You left the group.",
  "already-in": "You're already in this group.",
  "not-in": "You're not in this group.",
  host: "You host this group, so you can't leave it. Press Close to end it.",
  full: "This group is full.",
  closed: "This group is closed.",
  missing: "This group no longer exists.",
} as const;

/** Answers one Join, Leave or Close press. */
export async function execute(interaction: ButtonInteraction): Promise<void> {
  const parsed = parseLfgButton(interaction.customId);
  const service = interaction.client.lfg;
  if (!parsed || !service || !interaction.guildId) {
    await interaction.reply({ content: "Group posts aren't available right now.", flags: MessageFlags.Ephemeral });
    return;
  }
  await interaction.deferReply({ flags: MessageFlags.Ephemeral });
  const { action, id } = parsed;
  if (action === "close") {
    const post = await service.get(interaction.guildId, id);
    if (!post) { await interaction.editReply({ content: ANSWERS.missing }); return; }
    const member = interaction.inCachedGuild() ? interaction.member : null;
    const allowed = post.hostId === interaction.user.id || hasStaffRole(member) || Boolean(interaction.memberPermissions?.has(PermissionFlagsBits.ManageMessages));
    if (!allowed) { await interaction.editReply({ content: "Only the host or staff can close this group." }); return; }
    const closed = await service.close(interaction.guildId, id);
    if (!closed) { await interaction.editReply({ content: ANSWERS.closed }); return; }
    await service.refresh(closed).catch(() => undefined);
    await interaction.editReply({ content: "The group is closed." });
    return;
  }
  const change = action === "join" ? await service.join(interaction.guildId, id, interaction.user.id) : await service.leave(interaction.guildId, id, interaction.user.id);
  if (change.kind === "joined" || change.kind === "left") await service.refresh(change.post).catch(() => undefined);
  await interaction.editReply({ content: ANSWERS[change.kind] });
}

/**
 * Join, Leave and Close under a `/lfg` post (#51). Answers privately, then edits the post so everyone sees the new
 * member list. Close is checked here at click time: only the host, a staff role or Manage Messages may close.
 */
export class LfgButton extends RateLimitedInteractionHandler<ButtonInteraction> {
  public constructor(context: InteractionHandler.LoaderContext, options: InteractionHandler.Options) {
    super(context, { ...options, interactionHandlerType: InteractionHandlerTypes.Button });
  }

  public override parse(interaction: ButtonInteraction) {
    return parseLfgButton(interaction.customId) ? this.some() : this.none();
  }

  protected override handle(interaction: ButtonInteraction): Promise<void> {
    return execute(interaction);
  }
}
