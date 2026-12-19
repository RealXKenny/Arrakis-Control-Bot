import { InteractionHandler, InteractionHandlerTypes } from "@sapphire/framework";
import { GuildMember, MessageFlags, escapeMarkdown, type ButtonInteraction } from "discord.js";
import { RateLimitedInteractionHandler } from "../../../support/interactions/RateLimitedInteractionHandler.js";
import { VOTE_PREFIX, parseVoteId } from "../../../modules/community/polls/PollService.js";

/** The member's roles for this press, fetched when Discord sent a partial member. */
async function memberRoleIds(interaction: ButtonInteraction): Promise<string[]> {
  const member = interaction.member instanceof GuildMember ? interaction.member : await interaction.guild?.members.fetch(interaction.user.id).catch(() => null);
  return member ? [...member.roles.cache.keys()] : [];
}

/** An answer button under a community poll (#104): records the member's one vote, or moves it to this answer. */
export class PollVoteButton extends RateLimitedInteractionHandler<ButtonInteraction> {
  public constructor(context: InteractionHandler.LoaderContext, options: InteractionHandler.Options) {
    super(context, { ...options, interactionHandlerType: InteractionHandlerTypes.Button });
  }

  public override parse(interaction: ButtonInteraction) {
    return interaction.customId.startsWith(VOTE_PREFIX) ? this.some() : this.none();
  }

  protected override async handle(interaction: ButtonInteraction): Promise<void> {
    const vote = parseVoteId(interaction.customId);
    const service = interaction.client.polls;
    if (!vote || !service || !interaction.guildId) {
      await interaction.reply({ content: "This poll isn't available right now.", flags: MessageFlags.Ephemeral });
      return;
    }
    await interaction.deferReply({ flags: MessageFlags.Ephemeral });
    const result = await service.vote(interaction.guildId, vote.id, interaction.user.id, vote.option, await memberRoleIds(interaction));
    const content = pollVoteReply(result);
    await interaction.editReply({ content, allowedMentions: { parse: [] } });
  }
}

/** The private answer to a vote. */
export function pollVoteReply(result: Awaited<ReturnType<NonNullable<ButtonInteraction["client"]["polls"]>["vote"]>>): string {
  if (!result) return "This poll isn't available any more.";
  if ("refused" in result) return `Only members with the <@&${result.roleId}> role can vote in this poll.`;
  const answer = escapeMarkdown(result.answer);
  switch (result.outcome) {
    case "voted": return `✅ You voted for **${answer}**. Press another answer to move your vote.`;
    case "moved": return `✅ You moved your vote to **${answer}**.`;
    case "same": return `You already voted for **${answer}**.`;
    default: return "This poll has closed.";
  }
}
