import { Events, Listener } from "@sapphire/framework";
import type { GuildMember, PartialGuildMember } from "discord.js";

import { scopedLogger } from "../../client/logger.js";
import { grantVerifiedRole, readVerifiedRoleId } from "../../modules/community/verification/autoVerify.js";

/** A member who just accepted the server's Discord rules screen gets the verified role. */
class VerifiedRoleUpdate extends Listener<typeof Events.GuildMemberUpdate> {
  public constructor(context: Listener.LoaderContext) {
    super(context, { event: Events.GuildMemberUpdate });
  }

  public override async run(previous: GuildMember | PartialGuildMember, member: GuildMember): Promise<void> {
    const roleId = readVerifiedRoleId();
    if (!roleId || member.pending || previous.pending === false) return;
    // Raid mode (#79) holds new members for review; they get the role when staff let them in.
    if (this.container.client.raidMode?.isHeld(member.guild.id, member.id)) return;
    // New account review (#80): too-new accounts wait for staff, who give the role with Approve.
    if (this.container.client.newAccountReview?.isHeld(member.guild.id, member.id)) return;
    const logger = scopedLogger(this.container.logger, "COMMUNITY");
    await grantVerifiedRole(member, roleId, { info: (message) => logger.info(message), warn: (message, error) => logger.warn(message, error) });
  }
}

export { VerifiedRoleUpdate };
