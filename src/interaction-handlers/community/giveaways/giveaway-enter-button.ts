import { InteractionHandler, InteractionHandlerTypes } from "@sapphire/framework";
import { GuildMember, MessageFlags, type ButtonInteraction } from "discord.js";
import { RateLimitedInteractionHandler } from "../../../support/interactions/RateLimitedInteractionHandler.js";
import { ENTER_PREFIX, parseEnterId } from "../../../modules/community/giveaways/GiveawayService.js";
import type { EntrantFacts } from "../../../modules/community/giveaways/giveawayRules.js";
import { levelForXp } from "../../../modules/community/leveling/levelProgress.js";
import { withDeadline } from "../../../shared/async/withDeadline.js";

/** How long each entry-rule lookup may take; the reply is already deferred, so this only bounds a slow source. */
const FACT_DEADLINE_MS = 5_000;

/**
 * What the giveaway entry rules (#89) need to know about the member pressing Enter, read fresh for this press:
 * roles from the interaction's member (fetched when Discord sent a partial one), the leveling profile, and whether the
 * Console's Discord adapter reports a linked character. A source that is off or fails reads as null, which the rules
 * treat as "can't check right now" instead of letting the member in.
 */
async function entrantFacts(interaction: ButtonInteraction): Promise<EntrantFacts> {
  const { client, guildId, user } = interaction;
  const roles = async (): Promise<string[]> => {
    const member = interaction.member instanceof GuildMember ? interaction.member : await interaction.guild?.members.fetch(user.id).catch(() => null);
    return member ? [...member.roles.cache.keys()] : [];
  };
  const level = async (): Promise<number | null> => {
    if (!client.leveling || !guildId) return null;
    const profile = await withDeadline(client.leveling.profile(guildId, user.id), FACT_DEADLINE_MS).catch(() => null);
    return profile ? levelForXp(profile.xp) : null;
  };
  const linked = async (): Promise<boolean | null> => {
    if (!client.discordAdapter) return null;
    const player = await withDeadline(client.discordAdapter.getCurrentPlayer({ userId: user.id, commandName: "giveaway-enter" }), FACT_DEADLINE_MS).catch(() => undefined);
    return player === undefined ? null : player?.linked === true;
  };
  const [roleIds, memberLevel, isLinked] = await Promise.all([roles(), level(), linked()]);
  return { roleIds, level: memberLevel, linked: isLinked };
}

/** The Enter button under a giveaway: enters the member (when they meet its entry rules), or takes them out when they press it again. */
export class GiveawayEnterButton extends RateLimitedInteractionHandler<ButtonInteraction> {
  public constructor(context: InteractionHandler.LoaderContext, options: InteractionHandler.Options) {
    super(context, { ...options, interactionHandlerType: InteractionHandlerTypes.Button });
  }

  public override parse(interaction: ButtonInteraction) {
    return interaction.customId.startsWith(ENTER_PREFIX) ? this.some() : this.none();
  }

  protected override async handle(interaction: ButtonInteraction): Promise<void> {
    const id = parseEnterId(interaction.customId);
    const service = interaction.client.giveaways;
    if (!id || !service || !interaction.guildId) {
      await interaction.reply({ content: "This giveaway isn't available right now.", flags: MessageFlags.Ephemeral });
      return;
    }
    await interaction.deferReply({ flags: MessageFlags.Ephemeral });
    const result = await service.toggle(interaction.guildId, id, interaction.user.id, () => entrantFacts(interaction));
    const content =
      result === null
        ? "This giveaway has ended."
        : typeof result === "object"
          ? result.refused
          : result
            ? "🎉 You're in! Good luck. Press Enter again to leave."
            : "You left the giveaway.";
    await interaction.editReply({ content, allowedMentions: { parse: [] } });
  }
}

export { entrantFacts };
